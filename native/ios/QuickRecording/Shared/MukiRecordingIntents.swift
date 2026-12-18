import AppIntents
import Foundation

/// Primary iOS 18+ Control Center & Lock Screen Control intent.
/// Adopts `AudioRecordingIntent` so iOS permits background audio capture while
/// displaying the system recording indicator and keeping the mandatory Live Activity active.
@available(iOS 18.0, *)
public struct StartThoughtRecordingIntent: AudioRecordingIntent, LiveActivityIntent, ForegroundContinuableIntent {
  public static var title: LocalizedStringResource = "Record a thought"
  public static var description = IntentDescription(
    "Start recording a voice thought in Muki without leaving your current app."
  )
  public static var openAppWhenRun: Bool = false

  public init() {}

  @MainActor
  public func perform() async throws -> some IntentResult {
    #if !MUKI_WIDGET_EXTENSION
    let outcome = await MukiQuickRecordingCoordinator.shared.startRecordingFromIntent(
      entryPoint: "control_center"
    )
    if outcome.needsForegroundPermission {
      try await requestToContinueInForeground(
        IntentDialog("Open Muki to allow microphone access.")
      )
      _ = await MukiQuickRecordingCoordinator.shared.requestPermissionAndStartInForeground(
        entryPoint: "control_center"
      )
    }
    #endif
    return .result()
  }
}

/// Triggered from the Expanded Dynamic Island or Lock Screen Live Activity
/// to stop the active recording and open Muki directly on the Save or Discard review sheet.
@available(iOS 16.1, *)
public struct StopThoughtRecordingIntent: LiveActivityIntent {
  public static var title: LocalizedStringResource = "Stop recording"
  public static var description = IntentDescription(
    "Stop recording your thought and review it to save or discard."
  )
  public static var openAppWhenRun: Bool = true

  public init() {}

  @MainActor
  public func perform() async throws -> some IntentResult {
    #if !MUKI_WIDGET_EXTENSION
    _ = await MukiQuickRecordingCoordinator.shared.stopRecording()
    #endif
    return .result()
  }
}

/// App Shortcut intent exposed to the iPhone Action Button, Shortcuts app, Siri, and Spotlight.
/// Uses the exact same `MukiQuickRecordingCoordinator` singleton as Control Center & Lock Screen.
@available(iOS 16.4, *)
public struct RecordThoughtShortcutIntent: AppIntent, ForegroundContinuableIntent {
  public static var title: LocalizedStringResource = "Record a thought"
  public static var description = IntentDescription(
    "Start recording a voice thought in Muki via the Action Button or Siri."
  )
  public static var openAppWhenRun: Bool = false

  public init() {}

  @MainActor
  public func perform() async throws -> some IntentResult {
    #if !MUKI_WIDGET_EXTENSION
    if #available(iOS 18.0, *) {
      let outcome = await MukiQuickRecordingCoordinator.shared.startRecordingFromIntent(
        entryPoint: "action_button"
      )
      if outcome.needsForegroundPermission {
        try await requestToContinueInForeground(
          IntentDialog("Open Muki to allow microphone access.")
        )
        _ = await MukiQuickRecordingCoordinator.shared.requestPermissionAndStartInForeground(
          entryPoint: "action_button"
        )
      }
      return .result()
    } else {
      try await requestToContinueInForeground(
        IntentDialog("Opening Muki to record your thought.")
      )
      _ = await MukiQuickRecordingCoordinator.shared.requestPermissionAndStartInForeground(
        entryPoint: "action_button"
      )
      return .result()
    }
    #else
    return .result()
    #endif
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
      systemImageName: "mic.fill"
    )
  }
}
