import AVFoundation
import AudioToolbox
import Foundation

/// Plays the alarm on iOS.
///
/// - Uses the `.playback` audio session category, which ignores the Ring/Silent switch.
/// - iOS routes `.playback` audio to connected headphones only, and to the speaker otherwise.
///   When headphones are removed mid-alarm, playback continues on the speaker.
/// - Requires `audio` in UIBackgroundModes so playback can start while the app runs in the
///   background (kept alive by background location updates).
final class AlarmController: NSObject {
  static let shared = AlarmController()

  private(set) var isRinging = false
  private(set) var currentAlarmId: String?
  var onStoppedExternally: ((String?) -> Void)?

  private var player: AVAudioPlayer?
  private var generation = 0
  private var vibrationStep = 0

  private static let headphonePorts: Set<AVAudioSession.Port> = [
    .headphones, .bluetoothA2DP, .bluetoothHFP, .bluetoothLE, .usbAudio,
  ]

  private override init() {
    super.init()
    let center = NotificationCenter.default
    center.addObserver(self, selector: #selector(handleInterruption(_:)),
                       name: AVAudioSession.interruptionNotification, object: nil)
    center.addObserver(self, selector: #selector(handleRouteChange(_:)),
                       name: AVAudioSession.routeChangeNotification, object: nil)
  }

  static func headphonesConnected() -> Bool {
    AVAudioSession.sharedInstance().currentRoute.outputs.contains { headphonePorts.contains($0.portType) }
  }

  func start(alarmId: String) throws {
    if isRinging { stop() }

    let session = AVAudioSession.sharedInstance()
    try session.setCategory(.playback, mode: .default, options: [])
    try session.setActive(true)

    guard let url = Self.soundURL() else {
      throw NSError(domain: "WakeAlarm", code: 1,
                    userInfo: [NSLocalizedDescriptionKey: "wakepoint_alarm.wav is missing from the app bundle"])
    }
    let p = try AVAudioPlayer(contentsOf: url)
    p.numberOfLoops = -1
    p.volume = 0.35
    p.prepareToPlay()
    guard p.play() else {
      throw NSError(domain: "WakeAlarm", code: 2,
                    userInfo: [NSLocalizedDescriptionKey: "Audio playback could not start"])
    }

    player = p
    isRinging = true
    currentAlarmId = alarmId
    generation += 1
    vibrationStep = 0
    // iOS does not let apps change the system volume, so the sound fades up within it.
    p.setVolume(1.0, fadeDuration: 20)
    scheduleVibration(generation: generation)
  }

  func stop() {
    generation += 1
    isRinging = false
    currentAlarmId = nil
    player?.stop()
    player = nil
    try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
  }

  // MARK: - Vibration

  /// Pulses come closer together over time, and turn into double pulses.
  private func scheduleVibration(generation gen: Int) {
    guard isRinging, gen == generation else { return }
    let step = vibrationStep
    vibrationStep += 1

    AudioServicesPlaySystemSound(kSystemSoundID_Vibrate)
    if step >= 4 {
      DispatchQueue.main.asyncAfter(deadline: .now() + 0.45) { [weak self] in
        guard let self, self.isRinging, gen == self.generation else { return }
        AudioServicesPlaySystemSound(kSystemSoundID_Vibrate)
      }
    }
    let gap = max(2.5 - Double(step) * 0.2, 1.1)
    DispatchQueue.main.asyncAfter(deadline: .now() + gap) { [weak self] in
      self?.scheduleVibration(generation: gen)
    }
  }

  // MARK: - Session events

  @objc private func handleInterruption(_ note: Notification) {
    guard isRinging,
          let raw = note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt,
          AVAudioSession.InterruptionType(rawValue: raw) == .ended else { return }
    DispatchQueue.main.async { [weak self] in self?.resumeIfNeeded() }
  }

  @objc private func handleRouteChange(_ note: Notification) {
    guard isRinging else { return }
    // Headphones removed: AVAudioPlayer keeps going on the speaker, but make sure it didn't pause.
    DispatchQueue.main.async { [weak self] in self?.resumeIfNeeded() }
  }

  private func resumeIfNeeded() {
    guard isRinging, let p = player, !p.isPlaying else { return }
    try? AVAudioSession.sharedInstance().setActive(true)
    p.play()
  }

  // MARK: - Resources

  /// The sound is copied into the main bundle by the expo-notifications config plugin.
  private static func soundURL() -> URL? {
    if let url = Bundle.main.url(forResource: "wakepoint_alarm", withExtension: "wav") { return url }
    return Bundle(for: AlarmController.self).url(forResource: "wakepoint_alarm", withExtension: "wav")
  }
}
