package expo.modules.wakealarm

import android.app.NotificationManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.PowerManager
import android.provider.Settings
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record

class StartOptions : Record {
  @Field var alarmId: String = ""
  @Field var title: String = ""
  @Field var body: String = ""
  @Field var deepLink: String? = null
}

class WakeAlarmModule : Module() {
  private val context: Context
    get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()

  override fun definition() = ModuleDefinition {
    Name("WakeAlarm")

    Events("onStop")

    OnCreate {
      AlarmController.onStoppedExternally = { id -> sendEvent("onStop", mapOf("alarmId" to id)) }
    }

    OnDestroy {
      AlarmController.onStoppedExternally = null
    }

    OnActivityEntersForeground {
      if (AlarmController.isRinging) {
        AlarmController.applyLockScreenFlags(appContext.currentActivity, true)
      }
    }

    Function("isRinging") { AlarmController.isRinging }

    Function("currentAlarmId") { AlarmController.currentAlarmId }

    Function("areHeadphonesConnected") { AlarmController.headphonesConnected(context) }

    AsyncFunction("start") { options: StartOptions ->
      AlarmController.start(context, options.alarmId, options.title, options.body, options.deepLink)
      AlarmController.applyLockScreenFlags(appContext.currentActivity, true)
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("stop") {
      AlarmController.stop(context)
      AlarmController.applyLockScreenFlags(appContext.currentActivity, false)
    }.runOnQueue(Queues.MAIN)

    Function("canUseFullScreenIntent") {
      if (Build.VERSION.SDK_INT >= 34) {
        val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        nm.canUseFullScreenIntent()
      } else {
        true
      }
    }

    AsyncFunction("openFullScreenIntentSettings") {
      if (Build.VERSION.SDK_INT >= 34) {
        val intent = Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT)
          .setData(Uri.parse("package:${context.packageName}"))
          .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        context.startActivity(intent)
      }
    }

    Function("isIgnoringBatteryOptimizations") {
      val pm = context.getSystemService(Context.POWER_SERVICE) as PowerManager
      pm.isIgnoringBatteryOptimizations(context.packageName)
    }

    AsyncFunction("openBatteryOptimizationSettings") {
      // Opens the system list; does not need REQUEST_IGNORE_BATTERY_OPTIMIZATIONS.
      val intent = Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS)
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      context.startActivity(intent)
    }
  }
}
