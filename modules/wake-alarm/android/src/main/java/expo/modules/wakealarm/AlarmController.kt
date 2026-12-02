package expo.modules.wakealarm

import android.annotation.SuppressLint
import android.app.Activity
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.media.AudioAttributes
import android.media.AudioDeviceCallback
import android.media.AudioDeviceInfo
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.media.MediaPlayer
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.os.VibrationAttributes
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.util.Log

/**
 * Owns everything that happens while an alarm rings:
 *  - audio: headphones connected -> media stream (plays ONLY in the headphones);
 *           no headphones       -> alarm stream on the speaker (not muted by silent mode / DND)
 *  - re-routes live if headphones are plugged in / removed while ringing
 *  - gradually louder sound and escalating vibration
 *  - a full-screen notification so the alarm shows over the lock screen
 */
object AlarmController {
  private const val TAG = "WakeAlarm"
  const val CHANNEL_ID = "wakepoint_alarm_v1"
  const val NOTIFICATION_ID = 47110
  const val ACTION_STOP = "expo.modules.wakealarm.ACTION_STOP"

  private val handler = Handler(Looper.getMainLooper())

  var isRinging = false
    private set
  var currentAlarmId: String? = null
    private set

  /** Called when the alarm was stopped outside JS (e.g. the notification's "I'm awake" button). */
  var onStoppedExternally: ((String?) -> Unit)? = null

  private var player: MediaPlayer? = null
  private var usingHeadphones = false
  private var vibrator: Vibrator? = null
  private var vibrationStep = 0
  private var fadeStep = 0
  private var wakeLock: PowerManager.WakeLock? = null
  private var focusRequest: AudioFocusRequest? = null
  private var deviceCallback: AudioDeviceCallback? = null
  private val savedVolumes = mutableMapOf<Int, Int>()

  private val headphoneTypes: Set<Int> by lazy {
    val types = mutableSetOf(
      AudioDeviceInfo.TYPE_WIRED_HEADSET,
      AudioDeviceInfo.TYPE_WIRED_HEADPHONES,
      AudioDeviceInfo.TYPE_BLUETOOTH_A2DP,
      AudioDeviceInfo.TYPE_BLUETOOTH_SCO,
      AudioDeviceInfo.TYPE_USB_HEADSET,
    )
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) types.add(AudioDeviceInfo.TYPE_HEARING_AID)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) types.add(AudioDeviceInfo.TYPE_BLE_HEADSET)
    types
  }

  fun headphonesConnected(context: Context): Boolean {
    val am = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
    return am.getDevices(AudioManager.GET_DEVICES_OUTPUTS).any { it.type in headphoneTypes }
  }

  fun start(context: Context, alarmId: String, title: String, body: String, deepLink: String?) {
    val ctx = context.applicationContext
    if (isRinging) stopInternal(ctx)

    isRinging = true
    currentAlarmId = alarmId
    acquireWakeLock(ctx)
    showNotification(ctx, title, body, deepLink)
    startAudio(ctx)
    registerDeviceCallback(ctx)
    startVibration(ctx)
  }

  fun stop(context: Context) {
    stopInternal(context.applicationContext)
  }

  fun stopFromNotification(context: Context) {
    val id = currentAlarmId
    stopInternal(context.applicationContext)
    onStoppedExternally?.invoke(id)
  }

  fun applyLockScreenFlags(activity: Activity?, enabled: Boolean) {
    activity ?: return
    activity.runOnUiThread {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
        activity.setShowWhenLocked(enabled)
        activity.setTurnScreenOn(enabled)
      }
    }
  }

  private fun stopInternal(ctx: Context) {
    isRinging = false
    currentAlarmId = null
    handler.removeCallbacksAndMessages(null)

    releasePlayer()
    abandonFocus(ctx)
    restoreVolumes(ctx)
    unregisterDeviceCallback(ctx)
    vibrator?.cancel()
    vibrator = null

    val nm = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
    nm.cancel(NOTIFICATION_ID)

    wakeLock?.let { if (it.isHeld) it.release() }
    wakeLock = null
  }

  // ---------------------------------------------------------------- audio

  private fun startAudio(ctx: Context) {
    usingHeadphones = headphonesConnected(ctx)
    val usage = if (usingHeadphones) AudioAttributes.USAGE_MEDIA else AudioAttributes.USAGE_ALARM
    val stream = if (usingHeadphones) AudioManager.STREAM_MUSIC else AudioManager.STREAM_ALARM
    val attrs = AudioAttributes.Builder()
      .setUsage(usage)
      .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
      .build()

    // Make sure the alarm is audible. Headphones get a moderate floor to protect hearing;
    // the speaker gets a high floor because the user is asleep. Restored on stop.
    ensureMinimumVolume(ctx, stream, if (usingHeadphones) 0.5f else 0.85f)
    requestFocus(ctx, attrs)

    try {
      val mp = MediaPlayer()
      mp.setAudioAttributes(attrs)
      mp.setDataSource(ctx, soundUri(ctx))
      mp.isLooping = true
      mp.prepare()
      mp.setVolume(0.3f, 0.3f)
      mp.start()
      player = mp
      fadeStep = 0
      handler.post(fadeIn)
    } catch (e: Exception) {
      Log.e(TAG, "Unable to start alarm audio", e)
    }
  }

  private val fadeIn = object : Runnable {
    override fun run() {
      val mp = player ?: return
      fadeStep++
      val v = (0.3f + fadeStep * 0.035f).coerceAtMost(1f)
      try { mp.setVolume(v, v) } catch (_: IllegalStateException) { return }
      if (v < 1f) handler.postDelayed(this, 1000)
    }
  }

  private fun releasePlayer() {
    handler.removeCallbacks(fadeIn)
    player?.let {
      try { it.stop() } catch (_: IllegalStateException) {}
      it.release()
    }
    player = null
  }

  private fun soundUri(ctx: Context): Uri {
    // Bundled into res/raw by the expo-notifications config plugin (see app.json "sounds").
    val resId = ctx.resources.getIdentifier("wakepoint_alarm", "raw", ctx.packageName)
    if (resId != 0) return Uri.parse("android.resource://${ctx.packageName}/$resId")
    return android.media.RingtoneManager.getDefaultUri(android.media.RingtoneManager.TYPE_ALARM)
  }

  private fun ensureMinimumVolume(ctx: Context, stream: Int, fraction: Float) {
    val am = ctx.getSystemService(Context.AUDIO_SERVICE) as AudioManager
    try {
      val max = am.getStreamMaxVolume(stream)
      val current = am.getStreamVolume(stream)
      val floor = Math.round(max * fraction)
      if (current < floor) {
        if (!savedVolumes.containsKey(stream)) savedVolumes[stream] = current
        am.setStreamVolume(stream, floor, 0)
      }
    } catch (e: SecurityException) {
      // Changing volume can be refused while Do Not Disturb is on; the alarm still plays.
      Log.w(TAG, "Could not raise volume", e)
    }
  }

  private fun restoreVolumes(ctx: Context) {
    val am = ctx.getSystemService(Context.AUDIO_SERVICE) as AudioManager
    for ((stream, volume) in savedVolumes) {
      try { am.setStreamVolume(stream, volume, 0) } catch (_: SecurityException) {}
    }
    savedVolumes.clear()
  }

  private fun requestFocus(ctx: Context, attrs: AudioAttributes) {
    val am = ctx.getSystemService(Context.AUDIO_SERVICE) as AudioManager
    abandonFocus(ctx)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      val req = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
        .setAudioAttributes(attrs)
        // Keep ringing even if something else grabs focus.
        .setOnAudioFocusChangeListener { }
        .build()
      am.requestAudioFocus(req)
      focusRequest = req
    }
  }

  private fun abandonFocus(ctx: Context) {
    val am = ctx.getSystemService(Context.AUDIO_SERVICE) as AudioManager
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      focusRequest?.let { am.abandonAudioFocusRequest(it) }
    }
    focusRequest = null
  }

  /** Headphones plugged in or removed mid-alarm: rebuild the player on the right output. */
  private fun registerDeviceCallback(ctx: Context) {
    val am = ctx.getSystemService(Context.AUDIO_SERVICE) as AudioManager
    val cb = object : AudioDeviceCallback() {
      override fun onAudioDevicesAdded(addedDevices: Array<out AudioDeviceInfo>) = reroute(ctx)
      override fun onAudioDevicesRemoved(removedDevices: Array<out AudioDeviceInfo>) = reroute(ctx)
    }
    am.registerAudioDeviceCallback(cb, handler)
    deviceCallback = cb
  }

  private fun unregisterDeviceCallback(ctx: Context) {
    val am = ctx.getSystemService(Context.AUDIO_SERVICE) as AudioManager
    deviceCallback?.let { am.unregisterAudioDeviceCallback(it) }
    deviceCallback = null
  }

  private fun reroute(ctx: Context) {
    if (!isRinging) return
    if (headphonesConnected(ctx) == usingHeadphones) return
    releasePlayer()
    restoreVolumes(ctx)
    startAudio(ctx)
  }

  // ------------------------------------------------------------ vibration

  private fun startVibration(ctx: Context) {
    vibrator = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      (ctx.getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as VibratorManager).defaultVibrator
    } else {
      @Suppress("DEPRECATION")
      ctx.getSystemService(Context.VIBRATOR_SERVICE) as Vibrator
    }
    vibrationStep = 0
    handler.post(vibrationLoop)
  }

  /** Each pulse is longer and stronger than the previous one, and they come closer together. */
  private val vibrationLoop = object : Runnable {
    override fun run() {
      val v = vibrator ?: return
      if (!isRinging) return
      val step = vibrationStep++
      val duration = (300L + step * 120L).coerceAtMost(1400L)
      val amplitude = (70 + step * 20).coerceAtMost(255)
      vibrateOnce(v, duration, amplitude)
      val gap = (2200L - step * 150L).coerceAtLeast(600L)
      handler.postDelayed(this, duration + gap)
    }
  }

  @SuppressLint("MissingPermission")
  private fun vibrateOnce(v: Vibrator, duration: Long, amplitude: Int) {
    if (!v.hasVibrator()) return
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
      @Suppress("DEPRECATION")
      v.vibrate(duration)
      return
    }
    val amp = if (v.hasAmplitudeControl()) amplitude else VibrationEffect.DEFAULT_AMPLITUDE
    val effect = VibrationEffect.createOneShot(duration, amp)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      // USAGE_ALARM keeps vibrating in silent mode.
      v.vibrate(effect, VibrationAttributes.createForUsage(VibrationAttributes.USAGE_ALARM))
    } else {
      @Suppress("DEPRECATION")
      v.vibrate(effect, AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM).build())
    }
  }

  // ------------------------------------------------------------ wake lock

  @SuppressLint("WakelockTimeout")
  private fun acquireWakeLock(ctx: Context) {
    val pm = ctx.getSystemService(Context.POWER_SERVICE) as PowerManager
    val wl = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "WakePoint:alarm")
    // Safety net: never hold it for more than 10 minutes.
    wl.acquire(10 * 60 * 1000L)
    wakeLock = wl
  }

  // --------------------------------------------------------- notification

  private fun showNotification(ctx: Context, title: String, body: String, deepLink: String?) {
    val nm = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      val channel = NotificationChannel(CHANNEL_ID, "Arrival alarms", NotificationManager.IMPORTANCE_HIGH).apply {
        description = "Rings when you get close to your destination"
        setSound(null, null) // the sound is played by AlarmController
        enableVibration(false) // vibration too
        setBypassDnd(true)
        lockscreenVisibility = Notification.VISIBILITY_PUBLIC
      }
      nm.createNotificationChannel(channel)
    }

    val launch = ctx.packageManager.getLaunchIntentForPackage(ctx.packageName)?.apply {
      if (deepLink != null) {
        action = Intent.ACTION_VIEW
        data = Uri.parse(deepLink)
      }
      addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
    }
    val flags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    val contentIntent = launch?.let { PendingIntent.getActivity(ctx, 0, it, flags) }
    val stopIntent = PendingIntent.getBroadcast(
      ctx, 1,
      Intent(ctx, StopAlarmReceiver::class.java).setAction(ACTION_STOP),
      flags,
    )

    var icon = ctx.resources.getIdentifier("notification_icon", "drawable", ctx.packageName)
    if (icon == 0) icon = ctx.applicationInfo.icon

    val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      Notification.Builder(ctx, CHANNEL_ID)
    } else {
      @Suppress("DEPRECATION")
      Notification.Builder(ctx).setPriority(Notification.PRIORITY_MAX)
    }
    builder
      .setSmallIcon(icon)
      .setContentTitle(title)
      .setContentText(body)
      .setCategory(Notification.CATEGORY_ALARM)
      .setVisibility(Notification.VISIBILITY_PUBLIC)
      .setOngoing(true)
      .setAutoCancel(false)
    @Suppress("DEPRECATION")
    builder.addAction(0, "I'm awake", stopIntent)
    if (contentIntent != null) {
      builder.setContentIntent(contentIntent)
      // Opens the ringing screen over the lock screen (Android 14+: needs the
      // full-screen-intent permission, which Play grants to alarm apps).
      builder.setFullScreenIntent(contentIntent, true)
    }

    try {
      nm.notify(NOTIFICATION_ID, builder.build())
    } catch (e: SecurityException) {
      Log.w(TAG, "Notification permission missing; alarm will still sound", e)
    }
  }
}
