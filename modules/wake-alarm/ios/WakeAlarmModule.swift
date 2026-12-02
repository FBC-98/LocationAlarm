import ExpoModulesCore

struct StartOptions: Record {
  @Field var alarmId: String = ""
  @Field var title: String = ""
  @Field var body: String = ""
  @Field var deepLink: String? = nil
}

public final class WakeAlarmModule: Module {
  public func definition() -> ModuleDefinition {
    Name("WakeAlarm")

    Events("onStop")

    OnCreate {
      AlarmController.shared.onStoppedExternally = { [weak self] alarmId in
        self?.sendEvent("onStop", ["alarmId": alarmId as Any])
      }
    }

    OnDestroy {
      AlarmController.shared.onStoppedExternally = nil
    }

    Function("isRinging") { AlarmController.shared.isRinging }

    Function("currentAlarmId") { AlarmController.shared.currentAlarmId }

    Function("areHeadphonesConnected") { AlarmController.headphonesConnected() }

    AsyncFunction("start") { (options: StartOptions) in
      try AlarmController.shared.start(alarmId: options.alarmId)
    }.runOnQueue(.main)

    AsyncFunction("stop") {
      AlarmController.shared.stop()
    }.runOnQueue(.main)

    // Android-only concepts; harmless defaults on iOS.
    Function("canUseFullScreenIntent") { true }
    AsyncFunction("openFullScreenIntentSettings") {}
    Function("isIgnoringBatteryOptimizations") { true }
    AsyncFunction("openBatteryOptimizationSettings") {}
  }
}
