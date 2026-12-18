import Foundation
#if canImport(React)
import React
#endif

@objc(MukiIosQuickRecording)
final class MukiIosQuickRecordingModule: RCTEventEmitter {
  private var hasListeners = false
  private var observers: [NSObjectProtocol] = []

  override static func requiresMainQueueSetup() -> Bool {
    return true
  }

  override func supportedEvents() -> [String]! {
    return [
      "MukiIosQuickRecordingStateChanged",
      "MukiIosQuickRecordingAwaitingReview",
      "MukiIosQuickRecordingPermissionRequired",
    ]
  }

  override func startObserving() {
    hasListeners = true
    let nc = NotificationCenter.default

    observers.append(
      nc.addObserver(
        forName: MukiQuickRecordingCoordinator.stateChangedNotification,
        object: nil,
        queue: .main
      ) { [weak self] note in
        guard let self, self.hasListeners else { return }
        self.sendEvent(withName: "MukiIosQuickRecordingStateChanged", body: note.userInfo ?? [:])
      }
    )

    observers.append(
      nc.addObserver(
        forName: MukiQuickRecordingCoordinator.awaitingReviewNotification,
        object: nil,
        queue: .main
      ) { [weak self] note in
        guard let self, self.hasListeners else { return }
        self.sendEvent(withName: "MukiIosQuickRecordingAwaitingReview", body: note.userInfo ?? [:])
      }
    )

    observers.append(
      nc.addObserver(
        forName: MukiQuickRecordingCoordinator.permissionRequiredNotification,
        object: nil,
        queue: .main
      ) { [weak self] note in
        guard let self, self.hasListeners else { return }
        self.sendEvent(withName: "MukiIosQuickRecordingPermissionRequired", body: note.userInfo ?? [:])
      }
    )
  }

  override func stopObserving() {
    hasListeners = false
    for obs in observers {
      NotificationCenter.default.removeObserver(obs)
    }
    observers.removeAll()
  }

  @objc func isSupported(
    _ resolve: @escaping RCTPromiseResolveBlock,
    rejecter reject: @escaping RCTPromiseRejectBlock
  ) {
    if #available(iOS 16.1, *) {
      resolve(true)
    } else {
      resolve(false)
    }
  }

  @objc func getStatus(
    _ resolve: @escaping RCTPromiseResolveBlock,
    rejecter reject: @escaping RCTPromiseRejectBlock
  ) {
    Task { @MainActor in
      resolve(MukiQuickRecordingCoordinator.shared.getStatusDictionary())
    }
  }

  @objc func getMicrophonePermissionStatus(
    _ resolve: @escaping RCTPromiseResolveBlock,
    rejecter reject: @escaping RCTPromiseRejectBlock
  ) {
    Task { @MainActor in
      resolve(MukiQuickRecordingCoordinator.shared.microphonePermissionStatus())
    }
  }

  @objc func requestMicrophonePermission(
    _ resolve: @escaping RCTPromiseResolveBlock,
    rejecter reject: @escaping RCTPromiseRejectBlock
  ) {
    Task { @MainActor in
      let status = await MukiQuickRecordingCoordinator.shared.requestMicrophonePermission()
      resolve(status)
    }
  }

  @objc func startRecording(
    _ entryPoint: String,
    resolver resolve: @escaping RCTPromiseResolveBlock,
    rejecter reject: @escaping RCTPromiseRejectBlock
  ) {
    Task { @MainActor in
      let outcome = await MukiQuickRecordingCoordinator.shared.requestPermissionAndStartInForeground(
        entryPoint: entryPoint,
        requireLiveActivity: false
      )
      var result: [String: Any] = [
        "ok": outcome.ok,
        "liveActivityActive": outcome.liveActivityActive,
        "liveActivityDisabled": outcome.liveActivityDisabled,
        "permissionDenied": outcome.permissionDenied,
        "storageUnavailable": outcome.storageUnavailable,
      ]
      if let sid = outcome.sessionId { result["sessionId"] = sid }
      if let started = outcome.startedAtMs { result["startedAtMs"] = started }
      if let msg = outcome.errorMessage { result["errorMessage"] = msg }
      resolve(result)
    }
  }

  @objc func stopRecording(
    _ resolve: @escaping RCTPromiseResolveBlock,
    rejecter reject: @escaping RCTPromiseRejectBlock
  ) {
    Task { @MainActor in
      let outcome = await MukiQuickRecordingCoordinator.shared.stopRecording()
      var result: [String: Any] = [
        "ok": outcome.ok,
        "storageUnavailable": outcome.storageUnavailable,
      ]
      if let rec = outcome.recording { result["recording"] = rec.toDictionary() }
      if let msg = outcome.errorMessage { result["errorMessage"] = msg }
      resolve(result)
    }
  }

  @objc func togglePauseRecording(
    _ resolve: @escaping RCTPromiseResolveBlock,
    rejecter reject: @escaping RCTPromiseRejectBlock
  ) {
    Task { @MainActor in
      let ok = await MukiQuickRecordingCoordinator.shared.togglePauseRecording()
      resolve([
        "ok": ok,
        "isPaused": MukiQuickRecordingCoordinator.shared.isPaused,
      ])
    }
  }

  @objc func endLiveActivity(
    _ resolve: @escaping RCTPromiseResolveBlock,
    rejecter reject: @escaping RCTPromiseRejectBlock
  ) {
    Task { @MainActor in
      await MukiQuickRecordingCoordinator.shared.endAllLiveActivities()
      resolve(true)
    }
  }

  @objc func getPendingReviewRecording(
    _ resolve: @escaping RCTPromiseResolveBlock,
    rejecter reject: @escaping RCTPromiseRejectBlock
  ) {
    Task { @MainActor in
      resolve(MukiQuickRecordingCoordinator.shared.getPendingReviewDictionary() as Any)
    }
  }

  @objc func discardPendingRecording(
    _ id: String,
    resolver resolve: @escaping RCTPromiseResolveBlock,
    rejecter reject: @escaping RCTPromiseRejectBlock
  ) {
    Task { @MainActor in
      do {
        try MukiQuickRecordingCoordinator.shared.discardPendingRecording(id: id)
        resolve(true)
      } catch {
        reject("MUKI_STORAGE_ERROR", error.localizedDescription, error)
      }
    }
  }

  @objc func acknowledgeSavedRecording(
    _ id: String,
    resolver resolve: @escaping RCTPromiseResolveBlock,
    rejecter reject: @escaping RCTPromiseRejectBlock
  ) {
    Task { @MainActor in
      do {
        try MukiQuickRecordingCoordinator.shared.acknowledgeSavedRecording(id: id)
        resolve(true)
      } catch {
        reject("MUKI_STORAGE_ERROR", error.localizedDescription, error)
      }
    }
  }

  @objc func cleanupStaleTempRecordings(
    _ maxAgeMs: Double,
    resolver resolve: @escaping RCTPromiseResolveBlock,
    rejecter reject: @escaping RCTPromiseRejectBlock
  ) {
    Task { @MainActor in
      let count = MukiQuickRecordingCoordinator.shared.cleanupStaleTempRecordings(maxAgeMs: maxAgeMs)
      resolve(count)
    }
  }
}
