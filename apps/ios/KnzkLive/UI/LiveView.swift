import SwiftUI

/// 配信中の画面。上にサムネイル、中央にコメント、下に操作を置く。
struct LiveView: View {
    @Bindable var session: LiveSession

    @Environment(\.dismiss) private var dismiss
    @Environment(\.scenePhase) private var scenePhase
    @State private var showsMenu = false
    @FocusState private var isTyping: Bool

    var body: some View {
        ZStack {
            Theme.backdrop
            if session.isEnded { ended } else { content }
        }
        .animation(Theme.spring, value: session.isEnded)
        .interactiveDismissDisabled()
        .sheet(isPresented: $showsMenu) { LiveMenu(session: session, onLeave: leave) }
        .errorAlert($session.errorMessage)
        .onChange(of: scenePhase) { _, phase in
            if phase == .active { session.mic.resumeIfNeeded() }
        }
    }

    private var content: some View {
        VStack(spacing: 12) {
            VStack(spacing: 12) {
                status
                // 入力中はコメントを広く見せる
                if !isTyping {
                    ThumbnailButton(url: session.live.thumbnail?.url, isLoading: session.isUploadingThumbnail) { image in
                        guard let jpeg = image.thumbnailJPEG() else { return }
                        Task { await session.setThumbnail(jpeg) }
                    }
                    .transition(.opacity)
                }
                banner
            }
            .padding(.horizontal, 16)
            CommentList(session: session)
            VStack(spacing: 14) {
                CommentField(session: session, isTyping: $isTyping)
                if !isTyping { controls }
            }
            .padding(.horizontal, 16)
            .padding(.bottom, 8)
        }
        .animation(Theme.spring, value: isTyping)
    }

    private var status: some View {
        HStack(spacing: 10) {
            StatusBadge(isPublished: session.live.startedAt != nil, connection: session.connection)
            if let startedAt = session.live.startedAt {
                Text(startedAt, style: .timer).monospacedDigit().font(.subheadline.weight(.medium))
            }
            Spacer()
            if let viewers = session.viewers {
                Label(viewers.current.formatted(), systemImage: "eye.fill")
                    .font(.subheadline.weight(.medium))
                    .monospacedDigit()
                    .contentTransition(.numericText())
                    .foregroundStyle(Theme.secondary)
                    .accessibilityLabel("視聴者 \(viewers.current) 人")
            }
        }
        .frame(height: 32)
    }

    @ViewBuilder
    private var banner: some View {
        if session.connection == .stopped {
            Button { Task { await session.start() } } label: {
                Label("サーバーに再接続", systemImage: "arrow.clockwise")
            }
            .buttonStyle(PrimaryStyle())
        } else if session.needsPublish {
            Button("もう一度公開する", action: session.publishIfNeeded).buttonStyle(PrimaryStyle())
        } else if session.mic.isInterrupted {
            Label("電話などでマイクが止まっています。終わると自動で戻ります", systemImage: "exclamationmark.triangle.fill")
                .font(.footnote)
                .foregroundStyle(Theme.warning)
                .frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    private var controls: some View {
        HStack {
            Color.clear.frame(width: 56, height: 56)
            Spacer()
            if session.source == .microphone {
                MuteButton(mic: session.mic)
            } else {
                Label("画面を配信中", systemImage: "iphone.badge.play")
                    .font(.headline)
                    .foregroundStyle(Theme.accent)
                    .frame(height: 84)
            }
            Spacer()
            Button { showsMenu = true } label: {
                Image(systemName: "ellipsis")
                    .font(.title3.bold())
                    .foregroundStyle(.white)
                    .frame(width: 56, height: 56)
                    .background(Theme.surface, in: .circle)
            }
            .buttonStyle(PressableStyle())
            .accessibilityLabel("メニュー")
        }
    }

    private var ended: some View {
        VStack(spacing: 16) {
            Spacer()
            Image(systemName: "checkmark.circle.fill").font(.system(size: 56)).foregroundStyle(Theme.accent)
            Text("おつかれさまでした").font(.title.bold())
            if let start = session.live.startedAt, let end = session.live.endedAt {
                Text("\(Duration.seconds(end.timeIntervalSince(start)).formatted(.time(pattern: .hourMinuteSecond))) 配信しました")
                    .monospacedDigit()
                    .foregroundStyle(Theme.secondary)
            }
            if let sum = session.viewers?.sum {
                Text("のべ \(sum.formatted()) 人が視聴").foregroundStyle(Theme.secondary)
            }
            Spacer()
            Button("閉じる") { dismiss() }.buttonStyle(PrimaryStyle())
        }
        .padding(20)
        .transition(.opacity)
    }

    private func leave() {
        showsMenu = false
        Task {
            await session.close()
            dismiss()
        }
    }
}

private struct StatusBadge: View {
    let isPublished: Bool
    let connection: Connection

    var body: some View {
        Text(label)
            .font(.caption.bold())
            .foregroundStyle(connection == .live && isPublished ? .white : Theme.backgroundDeep)
            .padding(.horizontal, 10)
            .padding(.vertical, 5)
            .background(color, in: .capsule)
    }

    private var label: String {
        switch connection {
        case .stopped: "停止中"
        case .connecting: isPublished ? "再接続中" : "接続中"
        case .live: isPublished ? "LIVE" : "準備中"
        }
    }

    private var color: Color {
        switch connection {
        case .stopped: Theme.secondary
        case .connecting: Theme.warning
        case .live: isPublished ? Theme.live : Theme.warning
        }
    }
}

/// 声の大きさに合わせて輪が広がる。音が入っていることを、見るだけで確かめられる。
private struct MuteButton: View {
    @Bindable var mic: MicBroadcaster
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        Button { mic.isMuted.toggle() } label: {
            Image(systemName: mic.isMuted ? "mic.slash.fill" : "mic.fill")
                .font(.system(size: 30, weight: .semibold))
                .contentTransition(.symbolEffect(.replace))
                .foregroundStyle(mic.isMuted ? .white : Theme.backgroundDeep)
                .frame(width: 84, height: 84)
                .background(mic.isMuted ? Theme.live : Theme.accent, in: .circle)
                .background { if !mic.isMuted { ring } }
        }
        .buttonStyle(PressableStyle())
        .sensoryFeedback(.impact, trigger: mic.isMuted)
        .accessibilityLabel(mic.isMuted ? "ミュートを解除" : "ミュート")
        .overlay(alignment: .bottom) {
            if mic.isMuted {
                Text("ミュート中").font(.caption.bold()).foregroundStyle(Theme.live).fixedSize().offset(y: 20)
            }
        }
        .padding(.bottom, 12)
    }

    private var ring: some View {
        TimelineView(.animation(minimumInterval: 1 / 30)) { _ in
            let level = mic.level.normalized
            Circle()
                .fill(Theme.accent.opacity(reduceMotion ? 0.15 + level * 0.35 : 0.25))
                .scaleEffect(reduceMotion ? 1.15 : 1 + level * 0.35)
        }
    }
}
