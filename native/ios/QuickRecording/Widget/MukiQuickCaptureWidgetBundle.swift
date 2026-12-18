import ActivityKit
import AppIntents
import SwiftUI
import WidgetKit

@main
struct MukiQuickCaptureWidgetBundle: WidgetBundle {
  var body: some Widget {
    MukiRecordingLiveActivityWidget()
    MukiLockScreenRecordWidget()
    if #available(iOSApplicationExtension 18.0, *) {
      MukiRecordThoughtControlWidget()
    }
  }
}

// MARK: - Brand Palette & Cute Muki Mascot Vector View

private enum MukiWidgetPalette {
  static let hoodTeal = Color(red: 0.16, green: 0.39, blue: 0.45)
  static let hoodTealBright = Color(red: 0.22, green: 0.50, blue: 0.57)
  static let creamFace = Color(red: 0.99, green: 0.97, blue: 0.94)
  static let eyeTeal = Color(red: 0.11, green: 0.27, blue: 0.32)
  static let terracotta = Color(red: 0.85, green: 0.38, blue: 0.20)
  static let amberGlow = Color(red: 0.96, green: 0.63, blue: 0.38)
  static let pausedTint = Color(red: 0.95, green: 0.72, blue: 0.34)
}

/// Cute vector Muki mascot inspired by Muki's app icon:
/// rounded hood, warm cream face with happy curved `^ ^` eyes,
/// cradled terracotta thought orb, and twin sparkle ticks that animate while recording.
struct MukiMascotView: View {
  let isRecording: Bool
  let isPaused: Bool
  let wavePhase: Int
  var monochrome: Bool = false

  private var pulseActive: Bool {
    isRecording && !isPaused
  }

  private var sparkleScale: CGFloat {
    guard pulseActive else { return 0.9 }
    return wavePhase.isMultiple(of: 2) ? 1.12 : 0.92
  }

  var body: some View {
    GeometryReader { geo in
      let s = min(geo.size.width, geo.size.height)
      ZStack {
        // Soft breathing halo when actively listening
        if pulseActive && !monochrome {
          Circle()
            .fill(
              RadialGradient(
                colors: [
                  MukiWidgetPalette.terracotta.opacity(wavePhase.isMultiple(of: 2) ? 0.38 : 0.20),
                  Color.clear,
                ],
                center: .center,
                startRadius: s * 0.1,
                endRadius: s * 0.58
              )
            )
            .frame(width: s * 1.15, height: s * 1.15)
        }

        // Twin cute sparkle ticks above-right
        Group {
          Capsule()
            .fill(monochrome ? Color.primary : MukiWidgetPalette.terracotta)
            .frame(width: max(1.6, s * 0.09), height: max(3.2, s * 0.20))
            .rotationEffect(.degrees(16))
            .offset(x: s * 0.24, y: -s * 0.34)

          Capsule()
            .fill(monochrome ? Color.primary : MukiWidgetPalette.amberGlow)
            .frame(width: max(1.6, s * 0.085), height: max(3.0, s * 0.18))
            .rotationEffect(.degrees(54))
            .offset(x: s * 0.38, y: -s * 0.21)
        }
        .scaleEffect(sparkleScale)
        .opacity(isPaused ? 0.45 : 1.0)

        // Muki's rounded hood body
        RoundedRectangle(cornerRadius: s * 0.38, style: .continuous)
          .fill(
            monochrome
              ? Color.primary.opacity(0.92)
              : (pulseActive ? MukiWidgetPalette.hoodTealBright : MukiWidgetPalette.hoodTeal)
          )
          .frame(width: s * 0.78, height: s * 0.72)
          .offset(x: -s * 0.03, y: s * 0.05)

        // Cream inner face
        Ellipse()
          .fill(monochrome ? Color.black.opacity(0.85) : MukiWidgetPalette.creamFace)
          .frame(width: s * 0.54, height: s * 0.46)
          .offset(x: -s * 0.02, y: s * 0.02)

        // Happy curved eyes (^ ^)
        HStack(spacing: s * 0.12) {
          MukiHappyEyeArc()
            .stroke(
              monochrome ? Color.primary : MukiWidgetPalette.eyeTeal,
              style: StrokeStyle(lineWidth: max(1.3, s * 0.065), lineCap: .round)
            )
            .frame(width: s * 0.13, height: s * 0.075)

          MukiHappyEyeArc()
            .stroke(
              monochrome ? Color.primary : MukiWidgetPalette.eyeTeal,
              style: StrokeStyle(lineWidth: max(1.3, s * 0.065), lineCap: .round)
            )
            .frame(width: s * 0.13, height: s * 0.075)
        }
        .offset(x: -s * 0.02, y: -s * 0.04)

        // Warm terracotta thought orb held by Muki
        Circle()
          .fill(
            monochrome
              ? Color.primary
              : (isPaused ? MukiWidgetPalette.pausedTint : MukiWidgetPalette.terracotta)
          )
          .frame(width: s * 0.36, height: s * 0.32)
          .offset(x: s * 0.02, y: s * 0.22)

        // Left & right little rounded paws hugging the orb
        Capsule()
          .fill(monochrome ? Color.primary.opacity(0.92) : MukiWidgetPalette.hoodTeal)
          .frame(width: s * 0.22, height: s * 0.15)
          .rotationEffect(.degrees(18))
          .offset(x: -s * 0.22, y: s * 0.24)

        Capsule()
          .fill(monochrome ? Color.primary.opacity(0.92) : MukiWidgetPalette.hoodTeal)
          .frame(width: s * 0.17, height: s * 0.14)
          .rotationEffect(.degrees(-22))
          .offset(x: s * 0.25, y: s * 0.23)
      }
      .frame(width: geo.size.width, height: geo.size.height)
    }
    .animation(.easeInOut(duration: 0.35), value: wavePhase)
    .animation(.easeInOut(duration: 0.25), value: isPaused)
  }
}

private struct MukiHappyEyeArc: Shape {
  func path(in rect: CGRect) -> Path {
    var path = Path()
    path.move(to: CGPoint(x: rect.minX, y: rect.maxY))
    path.addQuadCurve(
      to: CGPoint(x: rect.maxX, y: rect.maxY),
      control: CGPoint(x: rect.midX, y: rect.minY)
    )
    return path
  }
}

/// Animated sound wave bars driven by live microphone levels & wavePhase.
private struct MukiWaveBarsView: View {
  let audioLevel: Double
  let wavePhase: Int
  let isPaused: Bool
  let barCount: Int
  let maxBarHeight: CGFloat
  let barWidth: CGFloat
  let spacing: CGFloat

  private func barHeight(at index: Int) -> CGFloat {
    if isPaused {
      return max(3.5, barWidth * 1.15)
    }
    // Keep a visible minimum amplitude floor so the recording state remains unmistakable
    // even when ActivityKit throttles routine microphone-level updates.
    let clampedLevel = max(0.32, min(1.0, audioLevel))
    let center = Double(barCount - 1) / 2.0
    let dist = abs(Double(index) - center) / max(1.0, center)
    let envelope = 1.0 - (dist * 0.42)
    let phaseAngle = Double(wavePhase) * 1.15 + Double(index) * 0.92
    let ripple = 0.55 + 0.45 * abs(sin(phaseAngle))
    let ratio = max(0.28, min(1.0, clampedLevel * envelope * ripple))
    return max(4.5, maxBarHeight * CGFloat(ratio))
  }

  var body: some View {
    HStack(alignment: .center, spacing: spacing) {
      ForEach(0..<barCount, id: \.self) { index in
        Capsule()
          .fill(
            isPaused
              ? AnyShapeStyle(MukiWidgetPalette.pausedTint.opacity(0.65))
              : AnyShapeStyle(
                  LinearGradient(
                    colors: [MukiWidgetPalette.amberGlow, MukiWidgetPalette.terracotta],
                    startPoint: .top,
                    endPoint: .bottom
                  )
                )
          )
          .frame(width: barWidth, height: barHeight(at: index))
      }
    }
    .frame(height: maxBarHeight, alignment: .center)
    .animation(.easeInOut(duration: 0.30), value: wavePhase)
    .animation(.easeInOut(duration: 0.25), value: isPaused)
  }
}

private func formatElapsedSeconds(_ seconds: Double) -> String {
  let total = max(0, Int(seconds.rounded()))
  let mins = total / 60
  let secs = total % 60
  return String(format: "%d:%02d", mins, secs)
}

// MARK: - iOS 18 Control Center, Lock Screen Control & Action Button Control

@available(iOS 18.0, *)
struct MukiRecordThoughtControlWidget: ControlWidget {
  var body: some ControlWidgetConfiguration {
    StaticControlConfiguration(kind: MukiQuickRecordingConstants.controlWidgetKind) {
      ControlWidgetButton(action: StartThoughtRecordingIntent()) {
        Label("Muki Capture", image: "muki_capture")
      }
    }
    .displayName("Muki Quick Capture")
    .description("Tap (or press Action Button) to start or stop a background Muki recording.")
  }
}

// MARK: - Dynamic Island & Lock Screen Live Activity

@available(iOS 16.1, *)
struct MukiRecordingLiveActivityWidget: Widget {
  var body: some WidgetConfiguration {
    ActivityConfiguration(for: MukiRecordingActivityAttributes.self) { context in
      // Lock Screen / Banner Live Activity
      MukiLockScreenLiveActivityView(state: context.state)
        .activityBackgroundTint(Color(red: 0.08, green: 0.11, blue: 0.12))
        .activitySystemActionForegroundColor(.white)
    } dynamicIsland: { context in
      DynamicIsland {
        DynamicIslandExpandedRegion(.leading) {
          HStack(spacing: 8) {
            MukiMascotView(
              isRecording: context.state.isRecording,
              isPaused: context.state.isPaused,
              wavePhase: context.state.wavePhase
            )
            .frame(width: 30, height: 30)

            VStack(alignment: .leading, spacing: 1) {
              Text("Muki")
                .font(.system(size: 13, weight: .bold))
                .foregroundStyle(.white)
              Text(context.state.isPaused ? "Paused" : "Listening")
                .font(.system(size: 11, weight: .medium))
                .foregroundStyle(
                  context.state.isPaused
                    ? MukiWidgetPalette.pausedTint
                    : MukiWidgetPalette.amberGlow
                )
            }
          }
          .padding(.leading, 4)
        }

        DynamicIslandExpandedRegion(.trailing) {
          if context.state.isRecording && !context.state.isPaused {
            Text(context.state.startedAt, style: .timer)
              .font(.system(size: 15, weight: .semibold, design: .monospaced))
              .monospacedDigit()
              .foregroundStyle(.white)
              .multilineTextAlignment(.trailing)
              .frame(minWidth: 50, alignment: .trailing)
              .padding(.trailing, 4)
          } else if context.state.isPaused {
            Text(formatElapsedSeconds(context.state.pausedElapsedSeconds))
              .font(.system(size: 15, weight: .semibold, design: .monospaced))
              .monospacedDigit()
              .foregroundStyle(MukiWidgetPalette.pausedTint)
              .frame(minWidth: 50, alignment: .trailing)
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
            VStack(spacing: 10) {
              MukiWaveBarsView(
                audioLevel: context.state.audioLevel,
                wavePhase: context.state.wavePhase,
                isPaused: context.state.isPaused,
                barCount: 9,
                maxBarHeight: 18,
                barWidth: 3.5,
                spacing: 4.5
              )
              MukiExpandedControlsRow(isPaused: context.state.isPaused)
            }
            .padding(.top, 4)
          }
        }
      } compactLeading: {
        MukiMascotView(
          isRecording: context.state.isRecording,
          isPaused: context.state.isPaused,
          wavePhase: context.state.wavePhase
        )
        .frame(width: 22, height: 22)
        .padding(.leading, 1)
      } compactTrailing: {
        HStack(spacing: 5) {
          MukiWaveBarsView(
            audioLevel: context.state.audioLevel,
            wavePhase: context.state.wavePhase,
            isPaused: context.state.isPaused,
            barCount: 3,
            maxBarHeight: 13,
            barWidth: 2.4,
            spacing: 2.0
          )
          if context.state.isRecording && !context.state.isPaused {
            Text(context.state.startedAt, style: .timer)
              .font(.system(size: 11.5, weight: .semibold, design: .monospaced))
              .monospacedDigit()
              .foregroundStyle(.white)
              .frame(maxWidth: 38, alignment: .trailing)
          } else if context.state.isPaused {
            HStack(spacing: 3) {
              Image(systemName: "pause.fill")
                .font(.system(size: 9.5, weight: .bold))
                .foregroundStyle(MukiWidgetPalette.pausedTint)
              Text(formatElapsedSeconds(context.state.pausedElapsedSeconds))
                .font(.system(size: 11, weight: .semibold, design: .monospaced))
                .monospacedDigit()
                .foregroundStyle(MukiWidgetPalette.pausedTint)
            }
          } else {
            Text("0:00")
              .font(.system(size: 11.5, design: .monospaced))
              .foregroundStyle(.secondary)
          }
        }
      } minimal: {
        MukiMascotView(
          isRecording: context.state.isRecording,
          isPaused: context.state.isPaused,
          wavePhase: context.state.wavePhase
        )
        .frame(width: 20, height: 20)
      }
      .widgetURL(URL(string: "muki://quick-recording?action=review"))
    }
  }
}

@available(iOS 16.1, *)
private struct MukiLockScreenLiveActivityView: View {
  let state: MukiRecordingActivityAttributes.ContentState

  var body: some View {
    HStack(spacing: 12) {
      ZStack {
        Circle()
          .fill(
            (state.isPaused ? MukiWidgetPalette.pausedTint : MukiWidgetPalette.terracotta)
              .opacity(0.18)
          )
          .frame(width: 44, height: 44)
        MukiMascotView(
          isRecording: state.isRecording,
          isPaused: state.isPaused,
          wavePhase: state.wavePhase
        )
        .frame(width: 34, height: 34)
      }

      VStack(alignment: .leading, spacing: 4) {
        HStack(spacing: 6) {
          Text(state.isPaused ? "Muki paused" : "Muki is listening")
            .font(.system(size: 14, weight: .semibold))
            .foregroundStyle(.white)
          if state.isRecording && !state.isPaused {
            Text(state.startedAt, style: .timer)
              .font(.system(size: 12.5, weight: .medium, design: .monospaced))
              .monospacedDigit()
              .foregroundStyle(Color.white.opacity(0.75))
          } else if state.isPaused {
            Text(formatElapsedSeconds(state.pausedElapsedSeconds))
              .font(.system(size: 12.5, weight: .medium, design: .monospaced))
              .monospacedDigit()
              .foregroundStyle(MukiWidgetPalette.pausedTint)
          }
        }

        MukiWaveBarsView(
          audioLevel: state.audioLevel,
          wavePhase: state.wavePhase,
          isPaused: state.isPaused,
          barCount: 7,
          maxBarHeight: 14,
          barWidth: 3.0,
          spacing: 3.5
        )
      }

      Spacer(minLength: 6)

      if state.isRecording {
        HStack(spacing: 8) {
          MukiPauseResumeCompactButton(isPaused: state.isPaused)
          MukiStopRecordingCompactButton()
        }
      }
    }
    .padding(.horizontal, 14)
    .padding(.vertical, 12)
  }
}

@available(iOS 16.1, *)
private struct MukiExpandedControlsRow: View {
  let isPaused: Bool

  var body: some View {
    HStack(spacing: 10) {
      if #available(iOS 17.0, *) {
        Button(intent: TogglePauseThoughtRecordingIntent()) {
          HStack(spacing: 5) {
            Image(systemName: isPaused ? "play.fill" : "pause.fill")
              .font(.system(size: 12, weight: .bold))
            Text(isPaused ? "Resume" : "Pause")
              .font(.system(size: 13, weight: .semibold))
          }
          .frame(maxWidth: .infinity)
          .padding(.vertical, 8)
          .background(Color.white.opacity(0.16))
          .foregroundStyle(.white)
          .clipShape(Capsule())
        }
        .buttonStyle(.plain)

        Button(intent: StopThoughtRecordingIntent()) {
          HStack(spacing: 5) {
            Image(systemName: "stop.fill")
              .font(.system(size: 12, weight: .bold))
            Text("Stop")
              .font(.system(size: 13, weight: .semibold))
          }
          .frame(maxWidth: .infinity)
          .padding(.vertical, 8)
          .background(MukiWidgetPalette.terracotta)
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
          .background(MukiWidgetPalette.terracotta)
          .foregroundStyle(.white)
          .clipShape(Capsule())
        }
      }
    }
  }
}

@available(iOS 16.1, *)
private struct MukiPauseResumeCompactButton: View {
  let isPaused: Bool

  var body: some View {
    if #available(iOS 17.0, *) {
      Button(intent: TogglePauseThoughtRecordingIntent()) {
        Image(systemName: isPaused ? "play.fill" : "pause.fill")
          .font(.system(size: 12, weight: .bold))
          .frame(width: 34, height: 34)
          .background(Color.white.opacity(0.16))
          .foregroundStyle(.white)
          .clipShape(Circle())
      }
      .buttonStyle(.plain)
    }
  }
}

@available(iOS 16.1, *)
private struct MukiStopRecordingCompactButton: View {
  var body: some View {
    if #available(iOS 17.0, *) {
      Button(intent: StopThoughtRecordingIntent()) {
        HStack(spacing: 4) {
          Image(systemName: "stop.fill")
            .font(.system(size: 11, weight: .bold))
          Text("Stop")
            .font(.system(size: 13, weight: .semibold))
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 8)
        .background(MukiWidgetPalette.terracotta)
        .foregroundStyle(.white)
        .clipShape(Capsule())
      }
      .buttonStyle(.plain)
    } else {
      Link(destination: URL(string: "muki://quick-recording?action=stop")!) {
        HStack(spacing: 4) {
          Image(systemName: "stop.fill")
            .font(.system(size: 11, weight: .bold))
          Text("Stop")
            .font(.system(size: 13, weight: .semibold))
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 8)
        .background(MukiWidgetPalette.terracotta)
        .foregroundStyle(.white)
        .clipShape(Capsule())
      }
    }
  }
}

// MARK: - Lock Screen Circular Widget (iOS 16+, Background Capture on iOS 18+)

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
      MukiLockScreenCircularWidgetView()
    }
    .configurationDisplayName("Muki Quick Capture")
    .description("Start recording a thought in the background right from your Lock Screen.")
    .supportedFamilies([.accessoryCircular])
  }
}

private struct MukiLockScreenCircularWidgetView: View {
  var body: some View {
    if #available(iOSApplicationExtension 18.0, *) {
      Button(intent: StartThoughtRecordingIntent()) {
        ZStack {
          AccessoryWidgetBackground()
          MukiMascotView(isRecording: false, isPaused: false, wavePhase: 0, monochrome: true)
            .frame(width: 34, height: 34)
        }
      }
      .buttonStyle(.plain)
    } else {
      ZStack {
        AccessoryWidgetBackground()
        MukiMascotView(isRecording: false, isPaused: false, wavePhase: 0, monochrome: true)
          .frame(width: 34, height: 34)
      }
      .widgetURL(URL(string: "muki://quick-recording?action=start&source=lock_screen"))
    }
  }
}
