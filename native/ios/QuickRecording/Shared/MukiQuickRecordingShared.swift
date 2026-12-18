import Foundation
import ActivityKit

public enum MukiQuickRecordingConstants {
  public static let appGroupId = "group.app.muki.assistant"
  public static let tempFolderName = "muki_quick_temp"
  public static let pendingReviewFileName = "pending_review.json"
  public static let autoSaveQueueFileName = "auto_save_queue.json"
  public static let runtimeStateFileName = "runtime_state.json"
  public static let controlWidgetKind = "app.muki.assistant.RecordThoughtControl"
  public static let lockScreenWidgetKind = "app.muki.assistant.LockScreenRecordWidget"
}

public enum MukiQuickRecordingStoreError: LocalizedError, Equatable {
  case sharedContainerUnavailable(appGroupId: String)
  case directoryCreationFailed(path: String, underlying: String)
  case persistenceFailed(fileName: String, underlying: String)

  public var errorDescription: String? {
    switch self {
    case .sharedContainerUnavailable(let appGroupId):
      return "Shared App Group storage (\(appGroupId)) is unavailable. Check iOS App Group entitlements."
    case .directoryCreationFailed(let path, let underlying):
      return "Could not prepare temporary recording folder at \(path): \(underlying)"
    case .persistenceFailed(let fileName, let underlying):
      return "Could not persist quick recording metadata (\(fileName)): \(underlying)"
    }
  }
}

@available(iOS 16.1, *)
public struct MukiRecordingActivityAttributes: ActivityAttributes {
  public struct ContentState: Codable, Hashable {
    public var isRecording: Bool
    public var isPaused: Bool
    public var startedAt: Date
    public var pausedElapsedSeconds: Double
    public var audioLevel: Double
    public var wavePhase: Int
    public var statusText: String
    public var sessionId: String

    public init(
      isRecording: Bool,
      isPaused: Bool = false,
      startedAt: Date,
      pausedElapsedSeconds: Double = 0,
      audioLevel: Double = 0.35,
      wavePhase: Int = 0,
      statusText: String = "Recording",
      sessionId: String
    ) {
      self.isRecording = isRecording
      self.isPaused = isPaused
      self.startedAt = startedAt
      self.pausedElapsedSeconds = pausedElapsedSeconds
      self.audioLevel = audioLevel
      self.wavePhase = wavePhase
      self.statusText = statusText
      self.sessionId = sessionId
    }
  }

  public var sessionId: String
  public var entryPoint: String

  public init(sessionId: String, entryPoint: String) {
    self.sessionId = sessionId
    self.entryPoint = entryPoint
  }
}

public struct MukiPendingReviewMetadata: Codable, Equatable {
  public let id: String
  public let uri: String
  public let fileName: String
  public let mimeType: String
  public let durationMs: Int
  public let sizeBytes: Int
  public let waveformSamples: [Double]
  public let startedAtMs: Double
  public let stoppedAtMs: Double
  public let entryPoint: String
  public let interruptedReason: String?
  public let autoSave: Bool?

  public init(
    id: String,
    uri: String,
    fileName: String,
    mimeType: String = "audio/wav",
    durationMs: Int,
    sizeBytes: Int,
    waveformSamples: [Double],
    startedAtMs: Double,
    stoppedAtMs: Double,
    entryPoint: String,
    interruptedReason: String? = nil,
    autoSave: Bool? = nil
  ) {
    self.id = id
    self.uri = uri
    self.fileName = fileName
    self.mimeType = mimeType
    self.durationMs = durationMs
    self.sizeBytes = sizeBytes
    self.waveformSamples = waveformSamples
    self.startedAtMs = startedAtMs
    self.stoppedAtMs = stoppedAtMs
    self.entryPoint = entryPoint
    self.interruptedReason = interruptedReason
    self.autoSave = autoSave
  }

  public func toDictionary() -> [String: Any] {
    var dict: [String: Any] = [
      "id": id,
      "uri": uri,
      "mimeType": mimeType,
      "durationMs": durationMs,
      "sizeBytes": sizeBytes,
      "waveformSamples": waveformSamples,
      "startedAtMs": startedAtMs,
      "stoppedAtMs": stoppedAtMs,
      "entryPoint": entryPoint,
    ]
    if let reason = interruptedReason {
      dict["interruptedReason"] = reason
    }
    if let autoSave {
      dict["autoSave"] = autoSave
    }
    return dict
  }
}

public struct MukiPersistedRuntimeState: Codable, Equatable {
  public var isRecording: Bool
  public var sessionId: String?
  public var entryPoint: String?
  public var startedAtMs: Double?
  public var permissionRequired: Bool
  public var activeTempFileName: String?

  public static let idle = MukiPersistedRuntimeState(
    isRecording: false,
    sessionId: nil,
    entryPoint: nil,
    startedAtMs: nil,
    permissionRequired: false,
    activeTempFileName: nil
  )
}

/// Manages temporary quick-capture files strictly inside the shared App Group container,
/// ensuring the main application and widget extension always read/write the same storage
/// and never silently diverge into process-local cache directories.
public final class MukiQuickRecordingStore {
  public static let shared = MukiQuickRecordingStore()

  private let fileManager = FileManager.default
  private let queue = DispatchQueue(label: "app.muki.assistant.quickrecording.store")

  private init() {}

  /// Resolves the shared App Group temporary recording directory.
  /// Throws `MukiQuickRecordingStoreError.sharedContainerUnavailable` instead of
  /// silently falling back to a process-local cache or tmp directory.
  public func tempDirectoryURL() throws -> URL {
    guard let baseDir = fileManager.containerURL(
      forSecurityApplicationGroupIdentifier: MukiQuickRecordingConstants.appGroupId
    ) else {
      throw MukiQuickRecordingStoreError.sharedContainerUnavailable(
        appGroupId: MukiQuickRecordingConstants.appGroupId
      )
    }

    let dir = baseDir.appendingPathComponent(
      MukiQuickRecordingConstants.tempFolderName,
      isDirectory: true
    )
    if !fileManager.fileExists(atPath: dir.path) {
      do {
        try fileManager.createDirectory(at: dir, withIntermediateDirectories: true)
      } catch {
        throw MukiQuickRecordingStoreError.directoryCreationFailed(
          path: dir.path,
          underlying: error.localizedDescription
        )
      }
    }
    return dir
  }

  public func makeTempAudioFileURL(sessionId: String) throws -> URL {
    return try tempDirectoryURL().appendingPathComponent("quick_\(sessionId).wav")
  }

  private func pendingReviewFileURL() throws -> URL {
    return try tempDirectoryURL().appendingPathComponent(MukiQuickRecordingConstants.pendingReviewFileName)
  }

  private func autoSaveQueueFileURL() throws -> URL {
    return try tempDirectoryURL().appendingPathComponent(MukiQuickRecordingConstants.autoSaveQueueFileName)
  }

  private func runtimeStateFileURL() throws -> URL {
    return try tempDirectoryURL().appendingPathComponent(MukiQuickRecordingConstants.runtimeStateFileName)
  }

  public func saveRuntimeState(_ state: MukiPersistedRuntimeState) throws {
    try queue.sync {
      let targetURL = try runtimeStateFileURL()
      do {
        let data = try JSONEncoder().encode(state)
        try data.write(to: targetURL, options: [.atomic])
      } catch {
        throw MukiQuickRecordingStoreError.persistenceFailed(
          fileName: MukiQuickRecordingConstants.runtimeStateFileName,
          underlying: error.localizedDescription
        )
      }
    }
  }

  public func loadRuntimeState() throws -> MukiPersistedRuntimeState {
    return try queue.sync {
      let url = try runtimeStateFileURL()
      guard fileManager.fileExists(atPath: url.path) else {
        return .idle
      }
      guard
        let data = try? Data(contentsOf: url),
        let decoded = try? JSONDecoder().decode(MukiPersistedRuntimeState.self, from: data)
      else {
        return .idle
      }
      return decoded
    }
  }

  public func savePendingReview(_ item: MukiPendingReviewMetadata) throws {
    try queue.sync {
      let targetURL = try pendingReviewFileURL()
      do {
        let data = try JSONEncoder().encode(item)
        try data.write(to: targetURL, options: [.atomic])
      } catch {
        throw MukiQuickRecordingStoreError.persistenceFailed(
          fileName: MukiQuickRecordingConstants.pendingReviewFileName,
          underlying: error.localizedDescription
        )
      }
    }
  }

  public func loadPendingReview() throws -> MukiPendingReviewMetadata? {
    return try queue.sync {
      let dir = try tempDirectoryURL()
      let reviewURL = dir.appendingPathComponent(MukiQuickRecordingConstants.pendingReviewFileName)
      guard fileManager.fileExists(atPath: reviewURL.path) else {
        return nil
      }
      guard
        let data = try? Data(contentsOf: reviewURL),
        let decoded = try? JSONDecoder().decode(MukiPendingReviewMetadata.self, from: data)
      else {
        return nil
      }
      let fileURL = dir.appendingPathComponent(decoded.fileName)
      guard fileManager.fileExists(atPath: fileURL.path) else {
        // Only remove stale metadata when the shared container is healthy and the audio file is absent
        try? fileManager.removeItem(at: reviewURL)
        return nil
      }
      return decoded
    }
  }

  /// Durably appends a background-stopped recording to `auto_save_queue.json` (deduplicated by ID).
  /// Allows multiple background captures before Muki opens without overwriting earlier recordings.
  public func enqueueAutoSave(_ item: MukiPendingReviewMetadata) throws {
    try queue.sync {
      let targetURL = try autoSaveQueueFileURL()
      var existing: [MukiPendingReviewMetadata] = []
      if
        fileManager.fileExists(atPath: targetURL.path),
        let data = try? Data(contentsOf: targetURL),
        let decoded = try? JSONDecoder().decode([MukiPendingReviewMetadata].self, from: data)
      {
        existing = decoded
      }
      if !existing.contains(where: { $0.id == item.id }) {
        existing.append(item)
      }
      do {
        let data = try JSONEncoder().encode(existing)
        try data.write(to: targetURL, options: [.atomic])
      } catch {
        throw MukiQuickRecordingStoreError.persistenceFailed(
          fileName: MukiQuickRecordingConstants.autoSaveQueueFileName,
          underlying: error.localizedDescription
        )
      }
    }
  }

  public func loadAutoSaveQueue() throws -> [MukiPendingReviewMetadata] {
    return try queue.sync {
      let dir = try tempDirectoryURL()
      let queueURL = dir.appendingPathComponent(MukiQuickRecordingConstants.autoSaveQueueFileName)
      guard fileManager.fileExists(atPath: queueURL.path) else {
        return []
      }
      guard
        let data = try? Data(contentsOf: queueURL),
        let decoded = try? JSONDecoder().decode([MukiPendingReviewMetadata].self, from: data)
      else {
        return []
      }
      let valid = decoded.filter { item in
        fileManager.fileExists(atPath: dir.appendingPathComponent(item.fileName).path)
      }
      if valid.count != decoded.count {
        if valid.isEmpty {
          try? fileManager.removeItem(at: queueURL)
        } else if let pruned = try? JSONEncoder().encode(valid) {
          try? pruned.write(to: queueURL, options: [.atomic])
        }
      }
      return valid
    }
  }

  public func deleteTemporaryRecording(id: String) throws {
    try queue.sync {
      let dir = try tempDirectoryURL()
      let reviewURL = dir.appendingPathComponent(MukiQuickRecordingConstants.pendingReviewFileName)
      let queueURL = dir.appendingPathComponent(MukiQuickRecordingConstants.autoSaveQueueFileName)
      var deletedAudio = false

      if
        let data = try? Data(contentsOf: reviewURL),
        let decoded = try? JSONDecoder().decode(MukiPendingReviewMetadata.self, from: data),
        decoded.id == id
      {
        let audioURL = dir.appendingPathComponent(decoded.fileName)
        if fileManager.fileExists(atPath: audioURL.path) {
          try? fileManager.removeItem(at: audioURL)
        }
        try? fileManager.removeItem(at: reviewURL)
        deletedAudio = true
      }

      if
        fileManager.fileExists(atPath: queueURL.path),
        let data = try? Data(contentsOf: queueURL),
        let decoded = try? JSONDecoder().decode([MukiPendingReviewMetadata].self, from: data)
      {
        if let matched = decoded.first(where: { $0.id == id }) {
          let audioURL = dir.appendingPathComponent(matched.fileName)
          if fileManager.fileExists(atPath: audioURL.path) {
            try? fileManager.removeItem(at: audioURL)
          }
          let remaining = decoded.filter { $0.id != id }
          if remaining.isEmpty {
            try? fileManager.removeItem(at: queueURL)
          } else if let encoded = try? JSONEncoder().encode(remaining) {
            try? encoded.write(to: queueURL, options: [.atomic])
          }
          deletedAudio = true
        }
      }

      if !deletedAudio {
        let candidate = dir.appendingPathComponent("quick_\(id).wav")
        if fileManager.fileExists(atPath: candidate.path) {
          try? fileManager.removeItem(at: candidate)
        }
      }
    }
  }

  public func cleanupStaleFiles(maxAgeMs: Double, protectedFileNames: Set<String>) throws -> Int {
    return try queue.sync {
      let dir = try tempDirectoryURL()
      guard let contents = try? fileManager.contentsOfDirectory(
        at: dir,
        includingPropertiesForKeys: [.contentModificationDateKey],
        options: [.skipsHiddenFiles]
      ) else {
        return 0
      }

      let cutoff = Date().addingTimeInterval(-(maxAgeMs / 1000.0))
      var removed = 0
      for url in contents where url.pathExtension.lowercased() == "wav" {
        let name = url.lastPathComponent
        if protectedFileNames.contains(name) { continue }
        let modDate = (try? url.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate) ?? .distantPast
        if modDate < cutoff {
          try? fileManager.removeItem(at: url)
          removed += 1
        }
      }
      return removed
    }
  }
}
