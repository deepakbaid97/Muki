import AppIntents
import Foundation

@available(iOS 16.0, *)
public enum MukiRecordingIntentError: Error, CustomLocalizedStringResourceConvertible {
  case startupFailed(String)

  public var localizedStringResource: LocalizedStringResource {
    switch self {
    case .startupFailed(let message):
      return LocalizedStringResource(stringLiteral: message)
    }
  }
}

/// Primary iOS 18+ Control Center, Lock Screen Control, Lock Screen Widget, and Action Button Control intent.
/// Adopts `AudioRecordingIntent` + `LiveActivityIntent` so iOS allows background audio
/// recording over other apps while displaying the system indicator and mandatory Live Activity.
/// Pressing again while already recording toggles cleanly to stop & auto-save in the background.
/// If Live Activities are disabled or fail to start, startup is rolled back and an error is thrown.
@available(iOS 18.0, *)
public struct StartThoughtRecordingIntent: AudioRecordingIntent, LiveActivityIntent {
  public static var title: LocalizedStringResource = "Record a thought"
  public static var description = IntentDescription(
    "Start or stop recording a voice thought in Muki in the background (requires iOS 18+ and Live Activities)."
  )
  public static var openAppWhenRun: Bool = false

  public init() {}

  @MainActor
  public func perform() async throws -> some IntentResult {
    #if !MUKI_WIDGET_EXTENSION
    // Toggle behavior: if a quick recording is already active (or paused), pressing
    // the Control Center button or Action Button again stops and auto-saves it in the background.
    if MukiQuickRecordingCoordinator.shared.hasActiveSession {
      _ = await MukiQuickRecordingCoordinator.shared.stopRecording(autoSave: true)
      return .result()
    }

    let outcome = await MukiQuickRecordingCoordinator.shared.startRecordingFromIntent(
      entryPoint: "control_center"
    )
    if outcome.needsForegroundPermission {
      try await requestToContinueInForeground(
        IntentDialog("Open Muki to allow microphone access.")
      )
      let fgOutcome = await MukiQuickRecordingCoordinator.shared.requestPermissionAndStartInForeground(
        entryPoint: "control_center",
        requireLiveActivity: true
      )
      if !fgOutcome.ok {
        throw MukiRecordingIntentError.startupFailed(
          fgOutcome.errorMessage ?? "Could not start recording in Muki."
        )
      }
      return .result()
    }
    if !outcome.ok {
      throw MukiRecordingIntentError.startupFailed(
        outcome.errorMessage ?? "Could not start recording. Ensure Live Activities are enabled for Muki."
      )
    }
    #endif
    return .result()
  }
}

#if !MUKI_WIDGET_EXTENSION
@available(iOS 18.0, *)
extension StartThoughtRecordingIntent: ForegroundContinuableIntent {}
#endif

/// Triggered from the Expanded Dynamic Island or Lock Screen Live Activity
/// to pause or resume the active recording directly in the background without opening Muki.
@available(iOS 16.1, *)
public struct TogglePauseThoughtRecordingIntent: LiveActivityIntent {
  public static var title: LocalizedStringResource = "Pause or resume recording"
  public static var description = IntentDescription(
    "Pause or resume your active Muki voice recording from the Dynamic Island or Lock Screen."
  )
  public static var openAppWhenRun: Bool = false

  public init() {}

  @MainActor
  public func perform() async throws -> some IntentResult {
    #if !MUKI_WIDGET_EXTENSION
    _ = await MukiQuickRecordingCoordinator.shared.togglePauseRecording()
    #endif
    return .result()
  }
}

/// Triggered from the Expanded Dynamic Island or Lock Screen Live Activity
/// to stop the active recording cleanly in the background without forcing Muki to the foreground.
@available(iOS 16.1, *)
public struct StopThoughtRecordingIntent: LiveActivityIntent {
  public static var title: LocalizedStringResource = "Stop recording"
  public static var description = IntentDescription(
    "Stop recording your thought in the background and queue it to save in Muki."
  )
  public static var openAppWhenRun: Bool = false

  public init() {}

  @MainActor
  public func perform() async throws -> some IntentResult {
    #if !MUKI_WIDGET_EXTENSION
    _ = await MukiQuickRecordingCoordinator.shared.stopRecording(autoSave: true)
    #endif
    return .result()
  }
}

/// Cross-version App Shortcut (iOS 16.4+) exposed to Siri, Shortcuts, Spotlight, and Action Button (Shortcut).
/// Because `AudioRecordingIntent` background capture is iOS 18+ only, this shortcut opens Muki directly
/// into recording via the shared `MukiQuickRecordingCoordinator`. On iOS 18+, users who want background
/// recording from the Action Button can also assign Muki's "Record a thought" Control.
@available(iOS 16.4, *)
public struct RecordThoughtShortcutIntent: AppIntent {
  public static var title: LocalizedStringResource = "Record a thought"
  public static var description = IntentDescription(
    "Open Muki straight into voice recording from Shortcuts or the Action Button."
  )
  public static var openAppWhenRun: Bool = true

  public init() {}

  @MainActor
  public func perform() async throws -> some IntentResult {
    #if !MUKI_WIDGET_EXTENSION
    let outcome = await MukiQuickRecordingCoordinator.shared.requestPermissionAndStartInForeground(
      entryPoint: "action_button",
      requireLiveActivity: false
    )
    if !outcome.ok {
      throw MukiRecordingIntentError.startupFailed(
        outcome.errorMessage ?? "Could not start recording in Muki."
      )
    }
    #endif
    return .result()
  }
}

@available(iOS 16.4, *)
public struct MukiAppShortcutsProvider: AppShortcutsProvider {
  @AppShortcutsBuilder
  public static var appShortcuts: [AppShortcut] {
    AppShortcut(
      intent: RecordThoughtShortcutIntent(),
      phrases: [
        "Record a thought in \(.applicationName)",
        "Capture a thought with \(.applicationName)",
        "Start recording in \(.applicationName)"
      ],
      shortTitle: "Record a thought",
      systemImageName: "waveform.badge.mic"
    )
  }
}
