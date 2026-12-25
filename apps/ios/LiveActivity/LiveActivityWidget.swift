import ActivityKit
import AppIntents
import SwiftUI
import WidgetKit

struct LiveActivityWidget: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: LiveActivityAttributes.self) { context in
            LockScreenView(state: context.state)
                .activityBackgroundTint(Theme.backgroundDeep.opacity(0.85))
                .activitySystemActionForegroundColor(.white)
        } dynamicIsland: { context in
            let state = context.state
            return DynamicIsland {
                DynamicIslandExpandedRegion(.leading) {
                    StatusBadge(status: state.status).padding(.leading, 4)
                }
                DynamicIslandExpandedRegion(.trailing) {
                    Viewers(count: state.viewers).padding(.trailing, 4)
                }
                DynamicIslandExpandedRegion(.bottom) {
                    HStack(spacing: 12) {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(state.title).font(.subheadline.bold()).lineLimit(1)
                            Detail(state: state)
                        }
                        Spacer(minLength: 0)
                        MuteButton(state: state)
                    }
                    .padding(.horizontal, 4)
                }
            } compactLeading: {
                StatusDot(status: state.status).padding(.leading, 4)
            } compactTrailing: {
                CompactIcon(state: state)
            } minimal: {
                CompactIcon(state: state)
            }
            .keylineTint(state.status.color)
        }
    }
}

private struct LockScreenView: View {
    let state: LiveActivityAttributes.ContentState

    var body: some View {
        HStack(spacing: 16) {
            VStack(alignment: .leading, spacing: 8) {
                HStack(spacing: 10) {
                    StatusBadge(status: state.status)
                    Viewers(count: state.viewers)
                }
                Text(state.title).font(.headline).lineLimit(1)
                Detail(state: state)
            }
            Spacer(minLength: 0)
            MuteButton(state: state)
        }
        .foregroundStyle(.white)
        .padding(16)
    }
}

/// 経過時間。止まっているときは、何が起きているかを出す
private struct Detail: View {
    let state: LiveActivityAttributes.ContentState

    var body: some View {
        Group {
            switch state.status {
            case .reconnecting: Text("再接続しています…")
            case .stopped: Text("アプリを開くと再開できます")
            case .preparing, .live:
                if let startedAt = state.startedAt {
                    HStack(spacing: 6) {
                        Text(startedAt, style: .timer)
                            .monospacedDigit()
                            // 経過時間の文字は、置けるだけ横に広がる
                            .frame(maxWidth: 60, alignment: .leading)
                        if state.isSharingScreen { Label("画面を共有中", systemImage: "rectangle.on.rectangle") }
                    }
                } else {
                    Text("配信を準備しています")
                }
            }
        }
        .font(.caption)
        .foregroundStyle(Theme.secondary)
        .lineLimit(1)
    }
}

private struct MuteButton: View {
    let state: LiveActivityAttributes.ContentState

    private var isMuted: Bool { state.isMuted || !state.hasMicrophone }

    var body: some View {
        Button(intent: ToggleMuteIntent()) {
            Image(systemName: isMuted ? "mic.slash.fill" : "mic.fill")
                .font(.title3.bold())
                .contentTransition(.symbolEffect(.replace))
                .foregroundStyle(isMuted ? .white : Theme.backgroundDeep)
                .frame(width: 52, height: 52)
                .background(isMuted ? Theme.live : Theme.accent, in: .circle)
        }
        .buttonStyle(.plain)
        .disabled(!state.hasMicrophone || state.status == .stopped)
        .opacity(state.status == .stopped ? 0.4 : 1)
        .accessibilityLabel(state.hasMicrophone ? (isMuted ? "ミュートを解除" : "ミュート") : "マイクはオフ")
    }
}

/// 小さい表示。届いていないときは、マイクよりもそのことを優先して見せる
private struct CompactIcon: View {
    let state: LiveActivityAttributes.ContentState

    var body: some View {
        switch state.status {
        case .live, .preparing: MicrophoneIcon(state: state)
        case .reconnecting, .stopped:
            Image(systemName: state.status == .stopped ? "stop.fill" : "arrow.trianglehead.clockwise")
                .foregroundStyle(state.status.color)
                .accessibilityLabel(state.status.label)
        }
    }
}

private struct MicrophoneIcon: View {
    let state: LiveActivityAttributes.ContentState

    private var isMuted: Bool { state.isMuted || !state.hasMicrophone }

    var body: some View {
        Image(systemName: isMuted ? "mic.slash.fill" : "mic.fill")
            .foregroundStyle(isMuted ? Theme.live : Theme.accent)
            .accessibilityLabel(state.hasMicrophone ? (isMuted ? "ミュート中" : "マイクはオン") : "マイクはオフ")
    }
}

private struct Viewers: View {
    let count: Int?

    var body: some View {
        if let count {
            Label(count.formatted(), systemImage: "eye.fill")
                .font(.caption.weight(.medium))
                .monospacedDigit()
                .foregroundStyle(Theme.secondary)
                .accessibilityLabel("視聴者 \(count) 人")
        }
    }
}

private struct StatusDot: View {
    let status: LiveActivityAttributes.Status

    var body: some View {
        Circle().fill(status.color).frame(width: 10, height: 10).accessibilityLabel(status.label)
    }
}

private struct StatusBadge: View {
    let status: LiveActivityAttributes.Status

    var body: some View {
        Text(status.label)
            .font(.caption2.bold())
            .foregroundStyle(status == .live ? .white : Theme.backgroundDeep)
            .padding(.horizontal, 8)
            .padding(.vertical, 3)
            .background(status.color, in: .capsule)
    }
}

private extension LiveActivityAttributes.Status {
    var label: String {
        switch self {
        case .preparing: "準備中"
        case .live: "LIVE"
        case .reconnecting: "再接続中"
        case .stopped: "停止中"
        }
    }

    var color: Color {
        switch self {
        case .preparing, .reconnecting: Theme.warning
        case .live: Theme.live
        case .stopped: Theme.secondary
        }
    }
}
