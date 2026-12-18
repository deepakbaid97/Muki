import AVFoundation
import ActivityKit
import Foundation
import UIKit

public struct MukiStartRecordingOutcome {
  public let ok: Bool
  public let sessionId: String?
  public let startedAtMs: Double?
  public let liveActivityActive: Bool
  public let permissionDenied: Bool
  public let needsForegroundPermission: Bool
  public let errorMessage: String?
}

public struct MukiStopRecordingOutcome {
  public let ok: Bool
  public let recording: MukiPendingReviewMetadata?
  public let errorMessage: String?
}

/// Single-source-of-truth native iOS recording coordinator used by:
/// - Control Center ControlWidget (`StartThoughtRecordingIntent`)
/// - Lock Screen Control / Widget
/// - iPhone Action Button & Siri (`RecordThoughtShortcutIntent`)
/// - Dynamic Island / Lock Screen Live Activity Stop button (`StopThoughtRecordingIntent`)
/// - React Native JS bridge (`MukiIosQuickRecordingModule`)
@MainActor
public final class MukiQuickRecordingCoordinator: NSObject, AVAudioRecorderDelegate {
  public static let shared = MukiQuickRecordingCoordinator()

  public static let stateChangedNotification = Notification.Name("MukiIosQuickRecordingStateChanged")
  public static let awaitingReviewNotification = Notification.Name("MukiIosQuickRecordingAwaitingReview")
  public static let permissionRequiredNotification = Notification.Name("MukiIosQuickRecordingPermissionRequired")

  private var recorder: AVAudioRecorder?
  private var activeSessionId: String?
  private var activeEntryPoint: String?
  private var activeFileURL: URL?
  private var activeStartedAt: Date?
  private var isTransitioning = false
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
    return recorder?.isRecording == true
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

  /// Entry point for App Intents (Control Center, Lock Screen, Action Button).
  /// Never starts duplicate sessions. If permission is missing, records `permissionRequired`
  /// so the intent can escalate cleanly to foreground without losing context.
  public func startRecordingFromIntent(entryPoint: String) async -> MukiStartRecordingOutcome {
    if isRecording || isTransitioning {
      return MukiStartRecordingOutcome(
        ok: true,
        sessionId: activeSessionId,
        startedAtMs: activeStartedAt.map { $0.timeIntervalSince1970 * 1000 },
        liveActivityActive: hasActiveLiveActivity(),
        permissionDenied: false,
        needsForegroundPermission: false,
        errorMessage: nil
      )
    }

    let perm = microphonePermissionStatus()
    if perm != "granted" {
      var state = MukiPersistedRuntimeState.idle
      state.permissionRequired = true
      state.entryPoint = entryPoint
      store.saveRuntimeState(state)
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
        permissionDenied: perm == "denied",
        needsForegroundPermission: true,
        errorMessage: "Microphone permission is required to record a thought."
      )
    }

    return await startRecordingInternal(entryPoint: entryPoint)
  }

  /// Called after escalating an intent to foreground or from the React Native bridge.
  public func requestPermissionAndStartInForeground(entryPoint: String) async -> MukiStartRecordingOutcome {
    let perm = await requestMicrophonePermission()
    if perm != "granted" {
      var state = MukiPersistedRuntimeState.idle
      state.permissionRequired = true
      state.entryPoint = entryPoint
      store.saveRuntimeState(state)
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
        permissionDenied: true,
        needsForegroundPermission: false,
        errorMessage: "Microphone permission is disabled. Enable Microphone for Muki in iOS Settings."
      )
    }
    return await startRecordingInternal(entryPoint: entryPoint)
  }

  private func startRecordingInternal(entryPoint: String) async -> MukiStartRecordingOutcome {
    if isRecording || isTransitioning {
      return MukiStartRecordingOutcome(
        ok: true,
        sessionId: activeSessionId,
        startedAtMs: activeStartedAt.map { $0.timeIntervalSince1970 * 1000 },
        liveActivityActive: hasActiveLiveActivity(),
        permissionDenied: false,
        needsForegroundPermission: false,
        errorMessage: nil
      )
    }

    // Do not silently overwrite an unreviewed temporary recording
    if store.loadPendingReview() != nil {
      return MukiStartRecordingOutcome(
        ok: false,
        sessionId: nil,
        startedAtMs: nil,
        liveActivityActive: false,
        permissionDenied: false,
        needsForegroundPermission: false,
        errorMessage: "A previous recording is awaiting review in Muki."
      )
    }

    isTransitioning = true
    defer { isTransitioning = false }

    let session = AVAudioSession.sharedInstance()
    do {
      try session.setCategory(
        .playAndRecord,
        mode: .spokenAudio,
        options: [.defaultToSpeaker, .allowBluetooth, .mixWithOthers]
      )
      try session.setActive(true, options: [])
    } catch {
      await endAllLiveActivities()
      return MukiStartRecordingOutcome(
        ok: false,
        sessionId: nil,
        startedAtMs: nil,
        liveActivityActive: false,
        permissionDenied: false,
        needsForegroundPermission: false,
        errorMessage: "Could not activate audio session: \(error.localizedDescription)"
      )
    }

    let sessionId = "ios_\(Int(Date().timeIntervalSince1970 * 1000))_\(UUID().uuidString.prefix(6))"
    let fileURL = store.makeTempAudioFileURL(sessionId: sessionId)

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
      await endAllLiveActivities()
      return MukiStartRecordingOutcome(
        ok: false,
        sessionId: nil,
        startedAtMs: nil,
        liveActivityActive: false,
        permissionDenied: false,
        needsForegroundPermission: false,
        errorMessage: "Could not start recording: \(error.localizedDescription)"
      )
    }

    let startedAt = Date()
    recorder = newRecorder
    activeSessionId = sessionId
    activeEntryPoint = entryPoint
    activeFileURL = fileURL
    activeStartedAt = startedAt
    waveformSamples = []

    // Start mandatory Live Activity for AudioRecordingIntent / Dynamic Island companion
    let liveActivityStarted = startLiveActivity(
      sessionId: sessionId,
      entryPoint: entryPoint,
      startedAt: startedAt
    )

    store.saveRuntimeState(
      MukiPersistedRuntimeState(
        isRecording: true,
        sessionId: sessionId,
        entryPoint: entryPoint,
        startedAtMs: startedAt.timeIntervalSince1970 * 1000,
        permissionRequired: false,
        activeTempFileName: fileURL.lastPathComponent
      )
    )

    startMeterSampling()
    broadcastStateChange()

    return MukiStartRecordingOutcome(
      ok: true,
      sessionId: sessionId,
      startedAtMs: startedAt.timeIntervalSince1970 * 1000,
      liveActivityActive: liveActivityStarted,
      permissionDenied: false,
      needsForegroundPermission: false,
      errorMessage: nil
    )
  }

  public func stopRecording(interruptedReason: String? = nil) async -> MukiStopRecordingOutcome {
    guard let currentRecorder = recorder, let sessionId = activeSessionId, let fileURL = activeFileURL else {
      await endAllLiveActivities()
      return MukiStopRecordingOutcome(
        ok: false,
        recording: store.loadPendingReview(),
        errorMessage: "No active recording session."
      )
    }

    if isTransitioning {
      return MukiStopRecordingOutcome(ok: false, recording: nil, errorMessage: "Stopping in progress.")
    }
    isTransitioning = true
    defer { isTransitioning = false }

    stopMeterSampling()

    let startedAt = activeStartedAt ?? Date()
    let entryPoint = activeEntryPoint ?? "control_center"
    let elapsedMs = max(
      Int(currentRecorder.currentTime * 1000),
      Int(Date().timeIntervalSince(startedAt) * 1000)
    )

    currentRecorder.stop()
    recorder = nil
    activeSessionId = nil
    activeEntryPoint = nil
    activeFileURL = nil
    activeStartedAt = nil

    try? AVAudioSession.sharedInstance().setActive(false, options: [.notifyOthersOnDeactivation])
    await endAllLiveActivities()

    store.saveRuntimeState(.idle)

    let attrs = try? FileManager.default.attributesOfItem(atPath: fileURL.path)
    let sizeBytes = (attrs?[.size] as? NSNumber)?.intValue ?? 0

    guard sizeBytes > 44 else {
      try? FileManager.default.removeItem(at: fileURL)
      broadcastStateChange()
      return MukiStopRecordingOutcome(
        ok: false,
        recording: nil,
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
      interruptedReason: interruptedReason
    )

    store.savePendingReview(metadata)
    broadcastStateChange()

    NotificationCenter.default.post(
      name: Self.awaitingReviewNotification,
      object: nil,
      userInfo: ["recording": metadata.toDictionary()]
    )

    return MukiStopRecordingOutcome(ok: true, recording: metadata, errorMessage: nil)
  }

  public func getStatusDictionary() -> [String: Any] {
    let runtime = store.loadRuntimeState()
    let pending = store.loadPendingReview()
    let recordingNow = isRecording
    let liveActive = hasActiveLiveActivity()

    var dict: [String: Any] = [
      "isRecording": recordingNow,
      "liveActivityActive": liveActive,
      "permissionRequired": !recordingNow && runtime.permissionRequired,
    ]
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
    return store.loadPendingReview()?.toDictionary()
  }

  public func discardPendingRecording(id: String) {
    store.deleteTemporaryRecording(id: id)
    clearPermissionFlagIfIdle()
    broadcastStateChange()
  }

  public func acknowledgeSavedRecording(id: String) {
    store.deleteTemporaryRecording(id: id)
    clearPermissionFlagIfIdle()
    broadcastStateChange()
  }

  public func cleanupStaleTempRecordings(maxAgeMs: Double) -> Int {
    var protected = Set<String>()
    if let activeName = activeFileURL?.lastPathComponent {
      protected.insert(activeName)
    }
    if let pendingName = store.loadPendingReview()?.fileName {
      protected.insert(pendingName)
    }
    return store.cleanupStaleFiles(maxAgeMs: maxAgeMs, protectedFileNames: protected)
  }

  public func endAllLiveActivities() async {
    if #available(iOS 16.1, *) {
      for activity in Activity<MukiRecordingActivityAttributes>.activities {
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
    }
  }

  // MARK: - Live Activity

  private func hasActiveLiveActivity() -> Bool {
    if #available(iOS 16.1, *) {
      return !Activity<MukiRecordingActivityAttributes>.activities.isEmpty
    }
    return false
  }

  private func startLiveActivity(sessionId: String, entryPoint: String, startedAt: Date) -> Bool {
    guard #available(iOS 16.1, *) else { return false }
    guard ActivityAuthorizationInfo().areActivitiesEnabled else { return false }

    // Ensure no stale Live Activities remain from prior sessions
    Task { @MainActor in
      for existing in Activity<MukiRecordingActivityAttributes>.activities {
        let ended = MukiRecordingActivityAttributes.ContentState(
          isRecording: false,
          startedAt: startedAt,
          statusText: "Stopped",
          sessionId: existing.attributes.sessionId
        )
        await existing.end(
          ActivityContent(state: ended, staleDate: nil),
          dismissalPolicy: .immediate
        )
      }
    }

    let attributes = MukiRecordingActivityAttributes(
      sessionId: sessionId,
      entryPoint: entryPoint
    )
    let state = MukiRecordingActivityAttributes.ContentState(
      isRecording: true,
      startedAt: startedAt,
      statusText: "Recording",
      sessionId: sessionId
    )
    do {
      _ = try Activity<MukiRecordingActivityAttributes>.request(
        attributes: attributes,
        content: ActivityContent(state: state, staleDate: nil),
        pushType: nil
      )
      return true
    } catch {
      return false
    }
  }

  // MARK: - Crash & Termination Recovery

  private func reconcileOrphanedStateOnBoot() {
    let runtime = store.loadRuntimeState()
    if runtime.isRecording && !isRecording {
      // App was terminated by iOS while recording; recover partial WAV if usable
      if let fileName = runtime.activeTempFileName, let sessionId = runtime.sessionId {
        let fileURL = store.tempDirectoryURL().appendingPathComponent(fileName)
        let attrs = try? FileManager.default.attributesOfItem(atPath: fileURL.path)
        let sizeBytes = (attrs?[.size] as? NSNumber)?.intValue ?? 0
        if sizeBytes > 44, store.loadPendingReview() == nil {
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
          store.savePendingReview(recovered)
        } else if sizeBytes <= 44 {
          try? FileManager.default.removeItem(at: fileURL)
        }
      }
      store.saveRuntimeState(.idle)
      Task { @MainActor in
        await self.endAllLiveActivities()
      }
    } else if !isRecording && hasActiveLiveActivity() {
      Task { @MainActor in
        await self.endAllLiveActivities()
      }
    }
  }

  private func clearPermissionFlagIfIdle() {
    if !isRecording {
      let runtime = store.loadRuntimeState()
      if runtime.permissionRequired {
        store.saveRuntimeState(.idle)
      }
    }
  }

  // MARK: - Metering & Waveform

  private func startMeterSampling() {
    stopMeterSampling()
    meterTimer = Timer.scheduledTimer(withTimeInterval: 0.15, repeats: true) { [weak self] _ in
      Task { @MainActor [weak self] in
        guard let self, let rec = self.recorder, rec.isRecording else { return }
        rec.updateMeters()
        let db = rec.averagePower(forChannel: 0)
        let clamped = max(-60.0, min(0.0, Double(db)))
        let normalized = 0.14 + ((clamped + 60.0) / 60.0) * 0.84
        if self.waveformSamples.count < 400 {
          self.waveformSamples.append((normalized * 100).rounded() / 100)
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
        // Keep recording on built-in mic if AVAudioRecorder stays active; otherwise finalize safely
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
