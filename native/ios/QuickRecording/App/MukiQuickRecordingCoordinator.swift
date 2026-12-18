import AVFoundation
import ActivityKit
import Foundation
import UIKit

public struct MukiStartRecordingOutcome {
  public let ok: Bool
  public let sessionId: String?
  public let startedAtMs: Double?
  public let liveActivityActive: Bool
  public let liveActivityDisabled: Bool
  public let permissionDenied: Bool
  public let needsForegroundPermission: Bool
  public let storageUnavailable: Bool
  public let errorMessage: String?
}

public struct MukiStopRecordingOutcome {
  public let ok: Bool
  public let recording: MukiPendingReviewMetadata?
  public let storageUnavailable: Bool
  public let errorMessage: String?
}

/// Single-source-of-truth native iOS recording coordinator used by:
/// - iOS 18+ Control Center & Lock Screen Controls (`StartThoughtRecordingIntent`)
/// - iOS 16+ Lock Screen Circular Widget (`muki://quick-recording`)
/// - Action Button & Siri Shortcuts (`RecordThoughtShortcutIntent`)
/// - Dynamic Island & Lock Screen Live Activity Stop button (`StopThoughtRecordingIntent`)
/// - React Native JS bridge (`MukiIosQuickRecordingModule`)
@MainActor
public final class MukiQuickRecordingCoordinator: NSObject, AVAudioRecorderDelegate {
  public static let shared = MukiQuickRecordingCoordinator()

  public static let stateChangedNotification = Notification.Name("MukiIosQuickRecordingStateChanged")
  public static let awaitingReviewNotification = Notification.Name("MukiIosQuickRecordingAwaitingReview")
  public static let permissionRequiredNotification = Notification.Name("MukiIosQuickRecordingPermissionRequired")

  private enum LiveActivityStartResult {
    case started(activityId: String)
    case disabled
    case unsupported
    case failed(String)
  }

  private var recorder: AVAudioRecorder?
  private var activeSessionId: String?
  private var activeEntryPoint: String?
  private var activeFileURL: URL?
  private var activeStartedAt: Date?
  private var segmentStartedAt: Date?
  private var accumulatedDurationSeconds: TimeInterval = 0
  private var isPausedState = false
  private var activeLiveActivityId: String?
  private var lastLiveActivityUpdateAt: Date = .distantPast
  private var lastPushedAudioLevel: Double = 0.42
  private var isLiveActivityUpdateInFlight = false
  private let liveActivityMinMeterInterval: TimeInterval = 0.65
  private let liveActivityRoutineInterval: TimeInterval = 1.10
  private var wavePhase = 0
  private var isStarting = false
  private var activeStopTask: Task<MukiStopRecordingOutcome, Never>?
  private var meterTimer: Timer?
  private var waveformSamples: [Double] = []
  private var observersInstalled = false

  private let store = MukiQuickRecordingStore.shared

  private override init() {
    super.init()
    installAudioSessionObservers()
    reconcileOrphanedStateOnBoot()
  }

  public var isRecording: Bool {
    return recorder?.isRecording == true || isPausedState
  }

  public var hasActiveSession: Bool {
    return recorder != nil && activeSessionId != nil
  }

  public var isPaused: Bool {
    return isPausedState
  }

  public func microphonePermissionStatus() -> String {
    if #available(iOS 17.0, *) {
      switch AVAudioApplication.shared.recordPermission {
      case .granted: return "granted"
      case .denied: return "denied"
      case .undetermined: return "undetermined"
      @unknown default: return "undetermined"
      }
    } else {
      switch AVAudioSession.sharedInstance().recordPermission {
      case .granted: return "granted"
      case .denied: return "denied"
      case .undetermined: return "undetermined"
      @unknown default: return "undetermined"
      }
    }
  }

  public func requestMicrophonePermission() async -> String {
    let current = microphonePermissionStatus()
    if current != "undetermined" {
      return current
    }
    if #available(iOS 17.0, *) {
      let granted = await AVAudioApplication.requestRecordPermission()
      return granted ? "granted" : "denied"
    } else {
      return await withCheckedContinuation { continuation in
        AVAudioSession.sharedInstance().requestRecordPermission { granted in
          continuation.resume(returning: granted ? "granted" : "denied")
        }
      }
    }
  }

  /// Entry point for iOS 18+ `AudioRecordingIntent` (Control Center, Lock Screen Control,
  /// and Action Button Control). Per Apple's `AudioRecordingIntent` requirements, a Live
  /// Activity MUST start and remain active; if Live Activity startup fails or is disabled,
  /// recording startup is rolled back cleanly.
  public func startRecordingFromIntent(entryPoint: String) async -> MukiStartRecordingOutcome {
    if isRecording || isStarting {
      return MukiStartRecordingOutcome(
        ok: true,
        sessionId: activeSessionId,
        startedAtMs: activeStartedAt.map { $0.timeIntervalSince1970 * 1000 },
        liveActivityActive: hasActiveLiveActivity(),
        liveActivityDisabled: false,
        permissionDenied: false,
        needsForegroundPermission: false,
        storageUnavailable: false,
        errorMessage: nil
      )
    }

    let perm = microphonePermissionStatus()
    if perm != "granted" {
      var state = MukiPersistedRuntimeState.idle
      state.permissionRequired = true
      state.entryPoint = entryPoint
      try? store.saveRuntimeState(state)
      NotificationCenter.default.post(
        name: Self.permissionRequiredNotification,
        object: nil,
        userInfo: ["entryPoint": entryPoint, "status": perm]
      )
      return MukiStartRecordingOutcome(
        ok: false,
        sessionId: nil,
        startedAtMs: nil,
        liveActivityActive: false,
        liveActivityDisabled: false,
        permissionDenied: perm == "denied",
        needsForegroundPermission: true,
        storageUnavailable: false,
        errorMessage: "Microphone permission is required to record a thought."
      )
    }

    return await startRecordingInternal(entryPoint: entryPoint, requireLiveActivity: true)
  }

  /// Called from the React Native bridge or foreground-escalated entry points
  /// (iOS 16-17 Lock Screen widget, App Shortcut, or after granting mic permission).
  public func requestPermissionAndStartInForeground(
    entryPoint: String,
    requireLiveActivity: Bool = false
  ) async -> MukiStartRecordingOutcome {
    let perm = await requestMicrophonePermission()
    if perm != "granted" {
      var state = MukiPersistedRuntimeState.idle
      state.permissionRequired = true
      state.entryPoint = entryPoint
      try? store.saveRuntimeState(state)
      NotificationCenter.default.post(
        name: Self.permissionRequiredNotification,
        object: nil,
        userInfo: ["entryPoint": entryPoint, "status": perm]
      )
      return MukiStartRecordingOutcome(
        ok: false,
        sessionId: nil,
        startedAtMs: nil,
        liveActivityActive: false,
        liveActivityDisabled: false,
        permissionDenied: true,
        needsForegroundPermission: false,
        storageUnavailable: false,
        errorMessage: "Microphone permission is disabled. Enable Microphone for Muki in iOS Settings."
      )
    }
    // Microphone permission is now granted; clear any persisted permission-required flag before starting
    clearPermissionFlagIfIdle()
    return await startRecordingInternal(
      entryPoint: entryPoint,
      requireLiveActivity: requireLiveActivity
    )
  }

  private func startRecordingInternal(
    entryPoint: String,
    requireLiveActivity: Bool
  ) async -> MukiStartRecordingOutcome {
    if let pendingStop = activeStopTask {
      _ = await pendingStop.value
    }

    if isRecording || isStarting {
      return MukiStartRecordingOutcome(
        ok: true,
        sessionId: activeSessionId,
        startedAtMs: activeStartedAt.map { $0.timeIntervalSince1970 * 1000 },
        liveActivityActive: hasActiveLiveActivity(),
        liveActivityDisabled: false,
        permissionDenied: false,
        needsForegroundPermission: false,
        storageUnavailable: false,
        errorMessage: nil
      )
    }

    // 1. Validate shared App Group storage up front (never silently fall back to process cache)
    let existingPending: MukiPendingReviewMetadata?
    do {
      existingPending = try store.loadPendingReview()
    } catch {
      return MukiStartRecordingOutcome(
        ok: false,
        sessionId: nil,
        startedAtMs: nil,
        liveActivityActive: false,
        liveActivityDisabled: false,
        permissionDenied: false,
        needsForegroundPermission: false,
        storageUnavailable: true,
        errorMessage: error.localizedDescription
      )
    }

    // Do not silently overwrite an unreviewed temporary recording
    if existingPending != nil {
      return MukiStartRecordingOutcome(
        ok: false,
        sessionId: nil,
        startedAtMs: nil,
        liveActivityActive: false,
        liveActivityDisabled: false,
        permissionDenied: false,
        needsForegroundPermission: false,
        storageUnavailable: false,
        errorMessage: "A previous recording is awaiting review in Muki."
      )
    }

    // 2. For AudioRecordingIntent sessions, verify Live Activities are enabled BEFORE starting audio
    if requireLiveActivity {
      guard #available(iOS 16.1, *) else {
        return MukiStartRecordingOutcome(
          ok: false,
          sessionId: nil,
          startedAtMs: nil,
          liveActivityActive: false,
          liveActivityDisabled: false,
          permissionDenied: false,
          needsForegroundPermission: false,
          storageUnavailable: false,
          errorMessage: "Background quick recording requires iOS 18 or later with Live Activities."
        )
      }
      if !ActivityAuthorizationInfo().areActivitiesEnabled {
        return MukiStartRecordingOutcome(
          ok: false,
          sessionId: nil,
          startedAtMs: nil,
          liveActivityActive: false,
          liveActivityDisabled: true,
          permissionDenied: false,
          needsForegroundPermission: false,
          storageUnavailable: false,
          errorMessage: "Live Activities are turned off for Muki. Enable Live Activities in iOS Settings to record from Control Center or the Lock Screen."
        )
      }
    }

    isStarting = true
    defer { isStarting = false }

    let sessionId = "ios_\(Int(Date().timeIntervalSince1970 * 1000))_\(UUID().uuidString.prefix(6))"
    let fileURL: URL
    do {
      fileURL = try store.makeTempAudioFileURL(sessionId: sessionId)
    } catch {
      return MukiStartRecordingOutcome(
        ok: false,
        sessionId: nil,
        startedAtMs: nil,
        liveActivityActive: false,
        liveActivityDisabled: false,
        permissionDenied: false,
        needsForegroundPermission: false,
        storageUnavailable: true,
        errorMessage: error.localizedDescription
      )
    }

    let startedAt = Date()

    // 3. Start the Live Activity FIRST (before AVAudioSession.setActive(true))!
    //    Apple's iOS 18 AudioRecordingIntent enforces that a Live Activity is active before
    //    activating background audio recording; starting AVAudioSession first can fail silently
    //    when launched from Control Center, Lock Screen, or Action Button.
    let liveResult = await startLiveActivity(
      sessionId: sessionId,
      entryPoint: entryPoint,
      startedAt: startedAt
    )

    let liveActivityActive: Bool
    switch liveResult {
    case .started(let activityId):
      liveActivityActive = true
      activeLiveActivityId = activityId
    case .disabled:
      if requireLiveActivity {
        await endAllLiveActivities()
        return MukiStartRecordingOutcome(
          ok: false,
          sessionId: nil,
          startedAtMs: nil,
          liveActivityActive: false,
          liveActivityDisabled: true,
          permissionDenied: false,
          needsForegroundPermission: false,
          storageUnavailable: false,
          errorMessage: "Live Activities are turned off for Muki. Enable Live Activities in iOS Settings to record in the background."
        )
      }
      liveActivityActive = false
      activeLiveActivityId = nil
    case .unsupported:
      if requireLiveActivity {
        await endAllLiveActivities()
        return MukiStartRecordingOutcome(
          ok: false,
          sessionId: nil,
          startedAtMs: nil,
          liveActivityActive: false,
          liveActivityDisabled: false,
          permissionDenied: false,
          needsForegroundPermission: false,
          storageUnavailable: false,
          errorMessage: "Live Activities are required for background AudioRecordingIntent capture."
        )
      }
      liveActivityActive = false
      activeLiveActivityId = nil
    case .failed(let reason):
      if requireLiveActivity {
        await endAllLiveActivities()
        return MukiStartRecordingOutcome(
          ok: false,
          sessionId: nil,
          startedAtMs: nil,
          liveActivityActive: false,
          liveActivityDisabled: false,
          permissionDenied: false,
          needsForegroundPermission: false,
          storageUnavailable: false,
          errorMessage: "Could not start recording Live Activity: \(reason)"
        )
      }
      liveActivityActive = false
      activeLiveActivityId = nil
    }

    // 4. Activate AVAudioSession and start AVAudioRecorder now that the Live Activity is running
    let session = AVAudioSession.sharedInstance()
    do {
      try session.setCategory(
        .playAndRecord,
        mode: .spokenAudio,
        options: [.defaultToSpeaker, .allowBluetooth, .mixWithOthers]
      )
      try session.setActive(true, options: [])
    } catch {
      activeLiveActivityId = nil
      await endAllLiveActivities()
      return MukiStartRecordingOutcome(
        ok: false,
        sessionId: nil,
        startedAtMs: nil,
        liveActivityActive: false,
        liveActivityDisabled: false,
        permissionDenied: false,
        needsForegroundPermission: false,
        storageUnavailable: false,
        errorMessage: "Could not activate audio session: \(error.localizedDescription)"
      )
    }

    // 16 kHz, 16-bit mono Linear PCM WAV — directly compatible with Muki's Whisper & speech pipeline
    let settings: [String: Any] = [
      AVFormatIDKey: Int(kAudioFormatLinearPCM),
      AVSampleRateKey: 16000.0,
      AVNumberOfChannelsKey: 1,
      AVLinearPCMBitDepthKey: 16,
      AVLinearPCMIsBigEndianKey: false,
      AVLinearPCMIsFloatKey: false,
      AVEncoderAudioQualityKey: AVAudioQuality.high.rawValue,
    ]

    let newRecorder: AVAudioRecorder
    do {
      newRecorder = try AVAudioRecorder(url: fileURL, settings: settings)
      newRecorder.delegate = self
      newRecorder.isMeteringEnabled = true
      guard newRecorder.prepareToRecord(), newRecorder.record() else {
        throw NSError(
          domain: "MukiQuickRecording",
          code: 1001,
          userInfo: [NSLocalizedDescriptionKey: "AVAudioRecorder failed to start."]
        )
      }
    } catch {
      try? FileManager.default.removeItem(at: fileURL)
      try? session.setActive(false, options: [.notifyOthersOnDeactivation])
      activeLiveActivityId = nil
      await endAllLiveActivities()
      return MukiStartRecordingOutcome(
        ok: false,
        sessionId: nil,
        startedAtMs: nil,
        liveActivityActive: false,
        liveActivityDisabled: false,
        permissionDenied: false,
        needsForegroundPermission: false,
        storageUnavailable: false,
        errorMessage: "Could not start recording: \(error.localizedDescription)"
      )
    }

    do {
      try store.saveRuntimeState(
        MukiPersistedRuntimeState(
          isRecording: true,
          sessionId: sessionId,
          entryPoint: entryPoint,
          startedAtMs: startedAt.timeIntervalSince1970 * 1000,
          permissionRequired: false,
          activeTempFileName: fileURL.lastPathComponent
        )
      )
    } catch {
      await rollbackFailedStartup(recorder: newRecorder, fileURL: fileURL, session: session)
      return MukiStartRecordingOutcome(
        ok: false,
        sessionId: nil,
        startedAtMs: nil,
        liveActivityActive: false,
        liveActivityDisabled: false,
        permissionDenied: false,
        needsForegroundPermission: false,
        storageUnavailable: true,
        errorMessage: error.localizedDescription
      )
    }

    recorder = newRecorder
    activeSessionId = sessionId
    activeEntryPoint = entryPoint
    activeFileURL = fileURL
    activeStartedAt = startedAt
    segmentStartedAt = startedAt
    accumulatedDurationSeconds = 0
    isPausedState = false
    wavePhase = 1
    lastPushedAudioLevel = 0.42
    lastLiveActivityUpdateAt = Date()
    isLiveActivityUpdateInFlight = false
    waveformSamples = []

    startMeterSampling()
    broadcastStateChange()

    return MukiStartRecordingOutcome(
      ok: true,
      sessionId: sessionId,
      startedAtMs: startedAt.timeIntervalSince1970 * 1000,
      liveActivityActive: liveActivityActive,
      liveActivityDisabled: false,
      permissionDenied: false,
      needsForegroundPermission: false,
      storageUnavailable: false,
      errorMessage: nil
    )
  }

  /// Pauses or resumes the active quick recording without ending the session or Live Activity.
  /// Called from the Dynamic Island / Lock Screen Live Activity Pause button or the in-app sheet.
  public func togglePauseRecording() async -> Bool {
    guard let currentRecorder = recorder, let sessionId = activeSessionId else {
      return false
    }

    if !isPausedState {
      let now = Date()
      if let segStart = segmentStartedAt ?? activeStartedAt {
        accumulatedDurationSeconds += max(0, now.timeIntervalSince(segStart))
      }
      currentRecorder.pause()
      isPausedState = true
      segmentStartedAt = nil
      await updateActiveLiveActivity(
        sessionId: sessionId,
        isPaused: true,
        startedAt: activeStartedAt ?? now,
        pausedElapsedSeconds: accumulatedDurationSeconds,
        audioLevel: 0.08,
        statusText: "Paused",
        force: true
      )
      broadcastStateChange()
      return true
    } else {
      let now = Date()
      guard currentRecorder.record() else {
        return false
      }
      isPausedState = false
      segmentStartedAt = now
      let effectiveStartedAt = now.addingTimeInterval(-accumulatedDurationSeconds)
      activeStartedAt = effectiveStartedAt
      wavePhase += 1
      lastPushedAudioLevel = 0.42
      await updateActiveLiveActivity(
        sessionId: sessionId,
        isPaused: false,
        startedAt: effectiveStartedAt,
        pausedElapsedSeconds: accumulatedDurationSeconds,
        audioLevel: 0.42,
        statusText: "Recording",
        force: true
      )
      broadcastStateChange()
      return true
    }
  }

  private func rollbackFailedStartup(
    recorder failedRecorder: AVAudioRecorder,
    fileURL: URL,
    session: AVAudioSession
  ) async {
    stopMeterSampling()
    failedRecorder.stop()
    try? FileManager.default.removeItem(at: fileURL)
    recorder = nil
    activeSessionId = nil
    activeEntryPoint = nil
    activeFileURL = nil
    activeStartedAt = nil
    segmentStartedAt = nil
    accumulatedDurationSeconds = 0
    isPausedState = false
    activeLiveActivityId = nil
    try? session.setActive(false, options: [.notifyOthersOnDeactivation])
    await endAllLiveActivities()
    try? store.saveRuntimeState(.idle)
    broadcastStateChange()
  }

  /// Coalesces duplicate or simultaneous stop requests (e.g. Dynamic Island Stop +
  /// incoming call audio interruption) so recording finalization executes exactly once.
  public func stopRecording(
    interruptedReason: String? = nil,
    autoSave: Bool = false
  ) async -> MukiStopRecordingOutcome {
    if let existingStop = activeStopTask {
      return await existingStop.value
    }

    let task = Task<MukiStopRecordingOutcome, Never> { @MainActor [weak self] in
      guard let self else {
        return MukiStopRecordingOutcome(
          ok: false,
          recording: nil,
          storageUnavailable: false,
          errorMessage: "Recording coordinator unavailable."
        )
      }
      return await self.performStopRecording(
        interruptedReason: interruptedReason,
        autoSave: autoSave
      )
    }
    activeStopTask = task
    let outcome = await task.value
    activeStopTask = nil
    return outcome
  }

  private func performStopRecording(
    interruptedReason: String? = nil,
    autoSave: Bool = false
  ) async -> MukiStopRecordingOutcome {
    guard let currentRecorder = recorder, let sessionId = activeSessionId, let fileURL = activeFileURL else {
      await endAllLiveActivities()
      let existing = try? store.loadPendingReview()
      return MukiStopRecordingOutcome(
        ok: false,
        recording: existing,
        storageUnavailable: false,
        errorMessage: "No active recording session."
      )
    }

    stopMeterSampling()

    let startedAt = activeStartedAt ?? Date()
    let entryPoint = activeEntryPoint ?? "control_center"
    let activeSegmentSeconds = isPausedState
      ? 0
      : max(0, Date().timeIntervalSince(segmentStartedAt ?? startedAt))
    let totalTrackedSeconds = accumulatedDurationSeconds + activeSegmentSeconds
    let elapsedMs = max(
      Int(currentRecorder.currentTime * 1000),
      Int(totalTrackedSeconds * 1000)
    )

    currentRecorder.stop()
    recorder = nil
    activeSessionId = nil
    activeEntryPoint = nil
    activeFileURL = nil
    activeStartedAt = nil
    segmentStartedAt = nil
    accumulatedDurationSeconds = 0
    isPausedState = false
    activeLiveActivityId = nil

    try? AVAudioSession.sharedInstance().setActive(false, options: [.notifyOthersOnDeactivation])
    await endAllLiveActivities()

    try? store.saveRuntimeState(.idle)

    let attrs = try? FileManager.default.attributesOfItem(atPath: fileURL.path)
    let sizeBytes = (attrs?[.size] as? NSNumber)?.intValue ?? 0

    guard sizeBytes > 44 else {
      try? FileManager.default.removeItem(at: fileURL)
      broadcastStateChange()
      return MukiStopRecordingOutcome(
        ok: false,
        recording: nil,
        storageUnavailable: false,
        errorMessage: "Recording was too short or empty."
      )
    }

    let normalizedWaveform = downsampleWaveform(waveformSamples, targetCount: 36)
    let metadata = MukiPendingReviewMetadata(
      id: sessionId,
      uri: fileURL.absoluteString,
      fileName: fileURL.lastPathComponent,
      mimeType: "audio/wav",
      durationMs: max(1000, elapsedMs),
      sizeBytes: sizeBytes,
      waveformSamples: normalizedWaveform,
      startedAtMs: startedAt.timeIntervalSince1970 * 1000,
      stoppedAtMs: Date().timeIntervalSince1970 * 1000,
      entryPoint: entryPoint,
      interruptedReason: interruptedReason,
      autoSave: autoSave ? true : nil
    )

    do {
      if autoSave {
        try store.enqueueAutoSave(metadata)
      } else {
        try store.savePendingReview(metadata)
      }
    } catch {
      // Preserve the temporary WAV file on disk if metadata persistence fails!
      broadcastStateChange()
      return MukiStopRecordingOutcome(
        ok: false,
        recording: metadata,
        storageUnavailable: true,
        errorMessage: error.localizedDescription
      )
    }

    broadcastStateChange()

    if !autoSave {
      NotificationCenter.default.post(
        name: Self.awaitingReviewNotification,
        object: nil,
        userInfo: ["recording": metadata.toDictionary()]
      )
    }

    return MukiStopRecordingOutcome(
      ok: true,
      recording: metadata,
      storageUnavailable: false,
      errorMessage: nil
    )
  }

  public func getStatusDictionary() -> [String: Any] {
    let recordingNow = isRecording
    let liveActive = hasActiveLiveActivity()

    var runtime = MukiPersistedRuntimeState.idle
    var pending: MukiPendingReviewMetadata? = nil
    var autoSaveQueue: [MukiPendingReviewMetadata] = []
    var storageError: String? = nil

    do {
      runtime = try store.loadRuntimeState()
      pending = try store.loadPendingReview()
      autoSaveQueue = try store.loadAutoSaveQueue()
    } catch {
      storageError = error.localizedDescription
    }

    var dict: [String: Any] = [
      "isRecording": recordingNow,
      "isPaused": recordingNow && isPausedState,
      "pausedElapsedMs": Int(accumulatedDurationSeconds * 1000),
      "liveActivityActive": liveActive,
      "permissionRequired": !recordingNow && runtime.permissionRequired,
      "autoSaveQueue": autoSaveQueue.map { $0.toDictionary() },
    ]
    if let storageError {
      dict["storageError"] = storageError
    }
    if recordingNow, let sid = activeSessionId {
      dict["sessionId"] = sid
    }
    if recordingNow, let ep = activeEntryPoint {
      dict["entryPoint"] = ep
    } else if runtime.permissionRequired, let ep = runtime.entryPoint {
      dict["entryPoint"] = ep
    }
    if recordingNow, let started = activeStartedAt {
      dict["startedAtMs"] = started.timeIntervalSince1970 * 1000
    }
    if let pendingReview = pending {
      dict["pendingReview"] = pendingReview.toDictionary()
    }
    return dict
  }

  public func getPendingReviewDictionary() -> [String: Any]? {
    return (try? store.loadPendingReview())?.toDictionary()
  }

  public func discardPendingRecording(id: String) throws {
    try store.deleteTemporaryRecording(id: id)
    clearPermissionFlagIfIdle()
    broadcastStateChange()
  }

  public func acknowledgeSavedRecording(id: String) throws {
    try store.deleteTemporaryRecording(id: id)
    clearPermissionFlagIfIdle()
    broadcastStateChange()
  }

  public func cleanupStaleTempRecordings(maxAgeMs: Double) -> Int {
    var protected = Set<String>()
    if let activeName = activeFileURL?.lastPathComponent {
      protected.insert(activeName)
    }
    if let pendingName = (try? store.loadPendingReview())?.fileName {
      protected.insert(pendingName)
    }
    if let queued = try? store.loadAutoSaveQueue() {
      for item in queued {
        protected.insert(item.fileName)
      }
    }
    return (try? store.cleanupStaleFiles(maxAgeMs: maxAgeMs, protectedFileNames: protected)) ?? 0
  }

  public func endAllLiveActivities(excludingActivityId: String? = nil) async {
    if #available(iOS 16.1, *) {
      let activities = Activity<MukiRecordingActivityAttributes>.activities
      for activity in activities {
        if let exclude = excludingActivityId, activity.id == exclude {
          continue
        }
        let finalState = MukiRecordingActivityAttributes.ContentState(
          isRecording: false,
          startedAt: Date(),
          statusText: "Stopped",
          sessionId: activity.attributes.sessionId
        )
        await activity.end(
          ActivityContent(state: finalState, staleDate: nil),
          dismissalPolicy: .immediate
        )
      }
      if excludingActivityId == nil {
        activeLiveActivityId = nil
      }
    }
  }

  // MARK: - Live Activity

  private func hasActiveLiveActivity() -> Bool {
    if #available(iOS 16.1, *) {
      return !Activity<MukiRecordingActivityAttributes>.activities.isEmpty
    }
    return false
  }

  /// Strictly serialized stale-activity cleanup followed by new Live Activity creation.
  /// Captures pre-existing stale activities and awaits their termination BEFORE calling
  /// `Activity.request`, guaranteeing cleanup can NEVER terminate the newly created activity.
  private func startLiveActivity(
    sessionId: String,
    entryPoint: String,
    startedAt: Date
  ) async -> LiveActivityStartResult {
    guard #available(iOS 16.1, *) else {
      return .unsupported
    }
    guard ActivityAuthorizationInfo().areActivitiesEnabled else {
      return .disabled
    }

    // 1. Capture ONLY pre-existing stale activities BEFORE requesting the new Live Activity
    let staleActivities = Activity<MukiRecordingActivityAttributes>.activities.filter {
      $0.attributes.sessionId != sessionId
    }
    for stale in staleActivities {
      let ended = MukiRecordingActivityAttributes.ContentState(
        isRecording: false,
        startedAt: startedAt,
        statusText: "Stopped",
        sessionId: stale.attributes.sessionId
      )
      await stale.end(
        ActivityContent(state: ended, staleDate: nil),
        dismissalPolicy: .immediate
      )
    }

    // 2. Request the new Live Activity only after stale cleanup has awaited completion
    let attributes = MukiRecordingActivityAttributes(
      sessionId: sessionId,
      entryPoint: entryPoint
    )
    let state = MukiRecordingActivityAttributes.ContentState(
      isRecording: true,
      isPaused: false,
      startedAt: startedAt,
      pausedElapsedSeconds: 0,
      audioLevel: 0.42,
      wavePhase: 1,
      statusText: "Recording",
      sessionId: sessionId
    )
    do {
      let created = try Activity<MukiRecordingActivityAttributes>.request(
        attributes: attributes,
        content: ActivityContent(state: state, staleDate: nil),
        pushType: nil
      )
      return .started(activityId: created.id)
    } catch {
      return .failed(error.localizedDescription)
    }
  }

  // MARK: - Crash & Termination Recovery

  private func reconcileOrphanedStateOnBoot() {
    guard let runtime = try? store.loadRuntimeState() else {
      // Storage unavailable: preserve any on-disk files untouched
      return
    }

    if runtime.isRecording && !isRecording {
      // App was terminated by iOS while recording; recover partial WAV if usable
      if
        let fileName = runtime.activeTempFileName,
        let sessionId = runtime.sessionId,
        let dir = try? store.tempDirectoryURL()
      {
        let fileURL = dir.appendingPathComponent(fileName)
        let attrs = try? FileManager.default.attributesOfItem(atPath: fileURL.path)
        let sizeBytes = (attrs?[.size] as? NSNumber)?.intValue ?? 0
        let existingPending = try? store.loadPendingReview()
        if sizeBytes > 44, existingPending == nil {
          let estimatedDurationMs = max(1000, Int((Double(sizeBytes - 44) / 32000.0) * 1000.0))
          let recovered = MukiPendingReviewMetadata(
            id: sessionId,
            uri: fileURL.absoluteString,
            fileName: fileName,
            mimeType: "audio/wav",
            durationMs: estimatedDurationMs,
            sizeBytes: sizeBytes,
            waveformSamples: [0.24, 0.42, 0.58, 0.46, 0.36, 0.5, 0.32],
            startedAtMs: runtime.startedAtMs ?? Date().timeIntervalSince1970 * 1000,
            stoppedAtMs: Date().timeIntervalSince1970 * 1000,
            entryPoint: runtime.entryPoint ?? "recovery",
            interruptedReason: "app_terminated"
          )
          try? store.savePendingReview(recovered)
        } else if sizeBytes <= 44 {
          try? FileManager.default.removeItem(at: fileURL)
        }
      }
      try? store.saveRuntimeState(.idle)
      endCapturedOrphanedActivitiesOnBoot()
    } else if !isRecording && hasActiveLiveActivity() {
      endCapturedOrphanedActivitiesOnBoot()
    }
  }

  /// Captures ONLY pre-existing orphaned Live Activities synchronously at boot so a
  /// deferred async Task can never accidentally end a new Live Activity started right after init.
  private func endCapturedOrphanedActivitiesOnBoot() {
    guard #available(iOS 16.1, *) else { return }
    let orphaned = Activity<MukiRecordingActivityAttributes>.activities
    guard !orphaned.isEmpty else { return }
    Task { @MainActor [weak self] in
      for activity in orphaned {
        if let activeId = self?.activeLiveActivityId, activeId == activity.id {
          continue
        }
        let ended = MukiRecordingActivityAttributes.ContentState(
          isRecording: false,
          startedAt: Date(),
          statusText: "Stopped",
          sessionId: activity.attributes.sessionId
        )
        await activity.end(
          ActivityContent(state: ended, staleDate: nil),
          dismissalPolicy: .immediate
        )
      }
    }
  }

  private func clearPermissionFlagIfIdle() {
    if !isRecording {
      if let runtime = try? store.loadRuntimeState(), runtime.permissionRequired {
        try? store.saveRuntimeState(.idle)
      }
    }
  }

  private func updateActiveLiveActivity(
    sessionId: String,
    isPaused: Bool,
    startedAt: Date,
    pausedElapsedSeconds: Double,
    audioLevel: Double,
    statusText: String,
    force: Bool = false
  ) async {
    guard #available(iOS 16.1, *) else { return }
    if !force && isLiveActivityUpdateInFlight {
      return
    }
    let activities = Activity<MukiRecordingActivityAttributes>.activities
    guard let activity = activities.first(where: { $0.id == activeLiveActivityId }) ?? activities.first else {
      return
    }
    isLiveActivityUpdateInFlight = true
    defer { isLiveActivityUpdateInFlight = false }
    let nextState = MukiRecordingActivityAttributes.ContentState(
      isRecording: true,
      isPaused: isPaused,
      startedAt: startedAt,
      pausedElapsedSeconds: pausedElapsedSeconds,
      audioLevel: audioLevel,
      wavePhase: wavePhase,
      statusText: statusText,
      sessionId: sessionId
    )
    await activity.update(ActivityContent(state: nextState, staleDate: nil))
    lastLiveActivityUpdateAt = Date()
    lastPushedAudioLevel = audioLevel
  }

  // MARK: - Metering & Waveform

  private func startMeterSampling() {
    stopMeterSampling()
    meterTimer = Timer.scheduledTimer(withTimeInterval: 0.15, repeats: true) { [weak self] _ in
      Task { @MainActor [weak self] in
        guard let self, let rec = self.recorder, rec.isRecording, !self.isPausedState else { return }
        rec.updateMeters()
        let db = rec.averagePower(forChannel: 0)
        let clamped = max(-60.0, min(0.0, Double(db)))
        let normalized = 0.14 + ((clamped + 60.0) / 60.0) * 0.84
        if self.waveformSamples.count < 400 {
          self.waveformSamples.append((normalized * 100).rounded() / 100)
        }

        // Throttle & coalesce ActivityKit meter updates so the visual experience stays responsive
        // without exceeding ActivityKit's update budget or piling up concurrent updates.
        let now = Date()
        let elapsedSincePush = now.timeIntervalSince(self.lastLiveActivityUpdateAt)
        let significantDelta = abs(normalized - self.lastPushedAudioLevel) >= 0.22
        let shouldPush =
          !self.isLiveActivityUpdateInFlight &&
          ((significantDelta && elapsedSincePush >= self.liveActivityMinMeterInterval) ||
            elapsedSincePush >= self.liveActivityRoutineInterval)

        if
          shouldPush,
          let sessionId = self.activeSessionId,
          let startedAt = self.activeStartedAt
        {
          self.wavePhase += 1
          await self.updateActiveLiveActivity(
            sessionId: sessionId,
            isPaused: false,
            startedAt: startedAt,
            pausedElapsedSeconds: self.accumulatedDurationSeconds,
            audioLevel: normalized,
            statusText: "Recording",
            force: false
          )
        }
      }
    }
  }

  private func stopMeterSampling() {
    meterTimer?.invalidate()
    meterTimer = nil
  }

  private func downsampleWaveform(_ raw: [Double], targetCount: Int) -> [Double] {
    guard !raw.isEmpty else {
      return [0.24, 0.44, 0.62, 0.48, 0.32, 0.5, 0.36]
    }
    if raw.count <= targetCount {
      return raw
    }
    var result: [Double] = []
    result.reserveCapacity(targetCount)
    let step = Double(raw.count) / Double(targetCount)
    for i in 0..<targetCount {
      let idx = min(raw.count - 1, Int(Double(i) * step))
      result.append(raw[idx])
    }
    return result
  }

  // MARK: - Audio Session Interruptions & Route Changes

  private func installAudioSessionObservers() {
    guard !observersInstalled else { return }
    observersInstalled = true
    let nc = NotificationCenter.default

    nc.addObserver(
      forName: AVAudioSession.interruptionNotification,
      object: AVAudioSession.sharedInstance(),
      queue: .main
    ) { [weak self] notification in
      guard
        let typeValue = notification.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt,
        let type = AVAudioSession.InterruptionType(rawValue: typeValue),
        type == .began
      else { return }

      Task { @MainActor [weak self] in
        guard let self, self.isRecording else { return }
        _ = await self.stopRecording(interruptedReason: "audio_interruption")
      }
    }

    nc.addObserver(
      forName: AVAudioSession.routeChangeNotification,
      object: AVAudioSession.sharedInstance(),
      queue: .main
    ) { [weak self] notification in
      guard
        let reasonValue = notification.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt,
        let reason = AVAudioSession.RouteChangeReason(rawValue: reasonValue),
        reason == .oldDeviceUnavailable
      else { return }

      Task { @MainActor [weak self] in
        guard let self, self.isRecording else { return }
        if self.recorder?.isRecording != true {
          _ = await self.stopRecording(interruptedReason: "audio_route_lost")
        }
      }
    }

    nc.addObserver(
      forName: AVAudioSession.mediaServicesWereResetNotification,
      object: AVAudioSession.sharedInstance(),
      queue: .main
    ) { [weak self] _ in
      Task { @MainActor [weak self] in
        guard let self, self.isRecording else { return }
        _ = await self.stopRecording(interruptedReason: "media_services_reset")
      }
    }
  }

  private func broadcastStateChange() {
    NotificationCenter.default.post(
      name: Self.stateChangedNotification,
      object: nil,
      userInfo: getStatusDictionary()
    )
  }

  // MARK: - AVAudioRecorderDelegate

  public nonisolated func audioRecorderEncodeErrorDidOccur(_ recorder: AVAudioRecorder, error: Error?) {
    Task { @MainActor in
      if self.isRecording {
        _ = await self.stopRecording(interruptedReason: "encode_error")
      }
    }
  }
}
