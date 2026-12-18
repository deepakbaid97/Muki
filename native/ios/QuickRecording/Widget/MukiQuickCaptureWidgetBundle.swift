import ActivityKit
import AppIntents
import SwiftUI
import WidgetKit

@main
struct MukiQuickCaptureWidgetBundle: WidgetBundle {
  var body: some Widget {
    if #available(iOS 16.1, *) {
      MukiRecordingLiveActivityWidget()
    }
    MukiLockScreenRecordWidget()
    if #available(iOS 18.0, *) {
      MukiRecordThoughtControlWidget()
    }
  }
}

// MARK: - iOS 18 Control Center & Lock Screen Control

@available(iOS 18.0, *)
struct MukiRecordThoughtControlWidget: ControlWidget {
  var body: some ControlWidgetConfiguration {
    StaticControlConfiguration(kind: MukiQuickRecordingConstants.controlWidgetKind) {
      ControlWidgetButton(action: StartThoughtRecordingIntent()) {
        Label("Record a thought", systemImage: "mic.fill")
      }
    }
    .displayName("Record a thought")
    .description("Start recording a thought in Muki without leaving your current app.")
  }
}

// MARK: - Dynamic Island & Lock Screen Live Activity

@available(iOS 16.1, *)
struct MukiRecordingLiveActivityWidget: Widget {
  var body: some WidgetConfiguration {
    ActivityConfiguration(for: MukiRecordingActivityAttributes.self) { context in
      // Lock Screen / Banner Live Activity
      MukiLockScreenLiveActivityView(state: context.state)
        .activityBackgroundTint(Color(red: 0.09, green: 0.11, blue: 0.12))
        .activitySystemActionForegroundColor(.white)
    } dynamicIsland: { context in
      DynamicIsland {
        DynamicIslandExpandedRegion(.leading) {
          HStack(spacing: 6) {
            Circle()
              .fill(context.state.isRecording ? Color.red : Color.gray)
              .frame(width: 9, height: 9)
            Text(context.state.isRecording ? "Recording" : "Stopped")
              .font(.system(size: 13, weight: .semibold))
              .foregroundStyle(.white)
          }
          .padding(.leading, 4)
        }

        DynamicIslandExpandedRegion(.trailing) {
          if context.state.isRecording {
            Text(context.state.startedAt, style: .timer)
              .font(.system(size: 14, weight: .semibold, design: .monospaced))
              .monospacedDigit()
              .foregroundStyle(.white)
              .multilineTextAlignment(.trailing)
              .frame(minWidth: 48, alignment: .trailing)
              .padding(.trailing, 4)
          } else {
            Text("0:00")
              .font(.system(size: 14, weight: .medium, design: .monospaced))
              .foregroundStyle(.secondary)
              .padding(.trailing, 4)
          }
        }

        DynamicIslandExpandedRegion(.bottom) {
          if context.state.isRecording {
            MukiStopRecordingActionView()
              .padding(.top, 6)
          }
        }
      } compactLeading: {
        HStack(spacing: 4) {
          Image(systemName: "mic.fill")
            .font(.system(size: 12, weight: .semibold))
            .foregroundStyle(context.state.isRecording ? Color.red : Color.gray)
        }
      } compactTrailing: {
        if context.state.isRecording {
          Text(context.state.startedAt, style: .timer)
            .font(.system(size: 12, weight: .semibold, design: .monospaced))
            .monospacedDigit()
            .foregroundStyle(.white)
            .frame(maxWidth: 44, alignment: .trailing)
        } else {
          Text("0:00")
            .font(.system(size: 12, design: .monospaced))
            .foregroundStyle(.secondary)
        }
      } minimal: {
        Image(systemName: "mic.fill")
          .font(.system(size: 12, weight: .semibold))
          .foregroundStyle(context.state.isRecording ? Color.red : Color.gray)
      }
      .widgetURL(URL(string: "muki://quick-recording?action=review"))
    }
  }
}

@available(iOS 16.1, *)
private struct MukiLockScreenLiveActivityView: View {
  let state: MukiRecordingActivityAttributes.ContentState

  var body: some View {
    HStack(spacing: 14) {
      ZStack {
        Circle()
          .fill(Color.red.opacity(0.22))
          .frame(width: 38, height: 38)
        Image(systemName: "mic.fill")
          .font(.system(size: 16, weight: .semibold))
          .foregroundStyle(state.isRecording ? Color.red : Color.gray)
      }

      VStack(alignment: .leading, spacing: 2) {
        Text(state.isRecording ? "Recording thought" : "Recording stopped")
          .font(.system(size: 14, weight: .semibold))
          .foregroundStyle(.white)
        if state.isRecording {
          Text(state.startedAt, style: .timer)
            .font(.system(size: 13, weight: .medium, design: .monospaced))
            .monospacedDigit()
            .foregroundStyle(Color.white.opacity(0.75))
        }
      }

      Spacer(minLength: 8)

      if state.isRecording {
        MukiStopRecordingCompactButton()
      }
    }
    .padding(.horizontal, 16)
    .padding(.vertical, 14)
  }
}

@available(iOS 16.1, *)
private struct MukiStopRecordingActionView: View {
  var body: some View {
    if #available(iOS 17.0, *) {
      Button(intent: StopThoughtRecordingIntent()) {
        HStack(spacing: 6) {
          Image(systemName: "stop.fill")
            .font(.system(size: 12, weight: .bold))
          Text("Stop recording")
            .font(.system(size: 13, weight: .semibold))
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, 8)
        .background(Color.red)
        .foregroundStyle(.white)
        .clipShape(Capsule())
      }
      .buttonStyle(.plain)
    } else {
      Link(destination: URL(string: "muki://quick-recording?action=stop")!) {
        HStack(spacing: 6) {
          Image(systemName: "stop.fill")
            .font(.system(size: 12, weight: .bold))
          Text("Stop recording")
            .font(.system(size: 13, weight: .semibold))
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, 8)
        .background(Color.red)
        .foregroundStyle(.white)
        .clipShape(Capsule())
      }
    }
  }
}

@available(iOS 16.1, *)
private struct MukiStopRecordingCompactButton: View {
  var body: some View {
    if #available(iOS 17.0, *) {
      Button(intent: StopThoughtRecordingIntent()) {
        HStack(spacing: 5) {
          Image(systemName: "stop.fill")
            .font(.system(size: 11, weight: .bold))
          Text("Stop")
            .font(.system(size: 13, weight: .semibold))
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 8)
        .background(Color.red)
        .foregroundStyle(.white)
        .clipShape(Capsule())
      }
      .buttonStyle(.plain)
    } else {
      Link(destination: URL(string: "muki://quick-recording?action=stop")!) {
        HStack(spacing: 5) {
          Image(systemName: "stop.fill")
            .font(.system(size: 11, weight: .bold))
          Text("Stop")
            .font(.system(size: 13, weight: .semibold))
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 8)
        .background(Color.red)
        .foregroundStyle(.white)
        .clipShape(Capsule())
      }
    }
  }
}

// MARK: - Lock Screen Circular Widget (iOS 16+)

struct MukiLockScreenEntry: TimelineEntry {
  let date: Date
}

struct MukiLockScreenProvider: TimelineProvider {
  func placeholder(in context: Context) -> MukiLockScreenEntry {
    MukiLockScreenEntry(date: Date())
  }

  func getSnapshot(in context: Context, completion: @escaping (MukiLockScreenEntry) -> Void) {
    completion(MukiLockScreenEntry(date: Date()))
  }

  func getTimeline(in context: Context, completion: @escaping (Timeline<MukiLockScreenEntry>) -> Void) {
    let timeline = Timeline(entries: [MukiLockScreenEntry(date: Date())], policy: .never)
    completion(timeline)
  }
}

struct MukiLockScreenRecordWidget: Widget {
  var body: some WidgetConfiguration {
    StaticConfiguration(
      kind: MukiQuickRecordingConstants.lockScreenWidgetKind,
      provider: MukiLockScreenProvider()
    ) { _ in
      ZStack {
        AccessoryWidgetBackground()
        Image(systemName: "mic.fill")
          .font(.system(size: 20, weight: .semibold))
      }
      .widgetURL(URL(string: "muki://quick-recording?action=start&source=lock_screen"))
    }
    .configurationDisplayName("Record a thought")
    .description("Tap from your Lock Screen to start recording a thought in Muki.")
    .supportedFamilies([.accessoryCircular])
  }
}
