package expo.modules.wakealarm

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/** Handles the "I'm awake" button on the alarm notification. */
class StopAlarmReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    if (intent.action == AlarmController.ACTION_STOP) {
      AlarmController.stopFromNotification(context)
    }
  }
}
