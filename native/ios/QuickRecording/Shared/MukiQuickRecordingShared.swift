import Foundation
import ActivityKit

public enum MukiQuickRecordingConstants {
  public static let appGroupId = "group.app.muki.assistant"
  public static let tempFolderName = "muki_quick_temp"
  public static let pendingReviewFileName = "pending_review.json"
  public static let runtimeStateFileName = "runtime_state.json"
  public static let controlWidgetKind = "app.muki.assistant.RecordThoughtControl"
  public static let lockScreenWidgetKind = "app.muki.assistant.LockScreenRecordWidget"
}

@available(iOS 16.1, *)
public struct MukiRecordingActivityAttributes: ActivityAttributes {
  public struct ContentState: Codable, Hashable {
    public var isRecording: Bool
    public var startedAt: Date
    public var statusText: String
    public var sessionId: String

    public init(
      isRecording: Bool,
      startedAt: Date,
      statusText: String = "Recording",
      sessionId: String
    ) {
      self.isRecording = isRecording
      self.startedAt = startedAt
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
    interruptedReason: String? = nil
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

/// Manages temporary quick-capture files inside the shared App Group container,
/// strictly separated from Muki's persistent `Documents/muki_audio` vault.
public final class MukiQuickRecordingStore {
  public static let shared = MukiQuickRecordingStore()

  private let fileManager = FileManager.default
  private let queue = DispatchQueue(label: "app.muki.assistant.quickrecording.store")

  private init() {}

  public func tempDirectoryURL() -> URL {
    let baseDir =
      fileManager.containerURL(forSecurityApplicationGroupIdentifier: MukiQuickRecordingConstants.appGroupId)
      ?? fileManager.urls(for: .cachesDirectory, in: .userDomainMask).first
      ?? fileManager.temporaryDirectory

    let dir = baseDir.appendingPathComponent(MukiQuickRecordingConstants.tempFolderName, isDirectory: true)
    if !fileManager.fileExists(atPath: dir.path) {
      try? fileManager.createDirectory(at: dir, withIntermediateDirectories: true)
    }
    return dir
  }

  public func makeTempAudioFileURL(sessionId: String) -> URL {
    return tempDirectoryURL().appendingPathComponent("quick_\(sessionId).wav")
  }

  private func pendingReviewFileURL() -> URL {
    return tempDirectoryURL().appendingPathComponent(MukiQuickRecordingConstants.pendingReviewFileName)
  }

  private func runtimeStateFileURL() -> URL {
    return tempDirectoryURL().appendingPathComponent(MukiQuickRecordingConstants.runtimeStateFileName)
  }

  public func saveRuntimeState(_ state: MukiPersistedRuntimeState) {
    queue.sync {
      if let data = try? JSONEncoder().encode(state) {
        try? data.write(to: runtimeStateFileURL(), options: [.atomic])
      }
    }
  }

  public func loadRuntimeState() -> MukiPersistedRuntimeState {
    return queue.sync {
      guard
        let data = try? Data(contentsOf: runtimeStateFileURL()),
        let decoded = try? JSONDecoder().decode(MukiPersistedRuntimeState.self, from: data)
      else {
        return .idle
      }
      return decoded
    }
  }

  public func savePendingReview(_ item: MukiPendingReviewMetadata) {
    queue.sync {
      if let data = try? JSONEncoder().encode(item) {
        try? data.write(to: pendingReviewFileURL(), options: [.atomic])
      }
    }
  }

  public func loadPendingReview() -> MukiPendingReviewMetadata? {
    return queue.sync {
      guard
        let data = try? Data(contentsOf: pendingReviewFileURL()),
        let decoded = try? JSONDecoder().decode(MukiPendingReviewMetadata.self, from: data)
      else {
        return nil
      }
      let fileURL = tempDirectoryURL().appendingPathComponent(decoded.fileName)
      guard fileManager.fileExists(atPath: fileURL.path) else {
        try? fileManager.removeItem(at: pendingReviewFileURL())
        return nil
      }
      return decoded
    }
  }

  public func deleteTemporaryRecording(id: String) {
    queue.sync {
      if
        let data = try? Data(contentsOf: pendingReviewFileURL()),
        let decoded = try? JSONDecoder().decode(MukiPendingReviewMetadata.self, from: data),
        decoded.id == id
      {
        let audioURL = tempDirectoryURL().appendingPathComponent(decoded.fileName)
        if fileManager.fileExists(atPath: audioURL.path) {
          try? fileManager.removeItem(at: audioURL)
        }
        try? fileManager.removeItem(at: pendingReviewFileURL())
      } else {
        let candidate = tempDirectoryURL().appendingPathComponent("quick_\(id).wav")
        if fileManager.fileExists(atPath: candidate.path) {
          try? fileManager.removeItem(at: candidate)
        }
      }
    }
  }

  public func cleanupStaleFiles(maxAgeMs: Double, protectedFileNames: Set<String>) -> Int {
    return queue.sync {
      let dir = tempDirectoryURL()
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
