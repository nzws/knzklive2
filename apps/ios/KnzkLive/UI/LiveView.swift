import SwiftUI

/// 配信中の画面。上にサムネイル、中央にコメント、下に操作を置く。
struct LiveView: View {
    @Bindable var session: LiveSession
    let onClose: () -> Void

    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.dynamicTypeSize) private var typeSize
    @State private var showsMenu = false
    @FocusState private var isTyping: Bool

    var body: some View {
        ZStack {
            Theme.backdrop
            if session.isEnded { ended } else { content }
        }
        .animation(Theme.spring, value: session.isEnded)
        .dimsWhenIdle(canDim)
        .sheet(isPresented: $showsMenu) { LiveMenu(session: session) }
        .errorAlert($session.errorMessage)
        .onChange(of: scenePhase) { _, phase in
            if phase == .active { session.mic.resumeIfNeeded() }
        }
    }

    /// 途切れたときや確かめてほしいことがあるときは、明るいままにして気づけるようにする
    private var canDim: Bool {
        session.source == .microphone && session.connection == .live && !session.mic.isInterrupted
            && !session.needsPublish && !session.isEnded
            && session.errorMessage == nil && !showsMenu && !isTyping
    }

    private var content: some View {
        VStack(spacing: 12) {
            VStack(spacing: 12) {
                status.zIndex(1)
                // 入力中はコメントを広く見せる
                if !isTyping {
                    ThumbnailButton(url: session.live.thumbnail?.url, isLoading: session.isUploadingThumbnail) { image in
                        guard let jpeg = image.thumbnailJPEG() else { return }
                        Task { await session.setThumbnail(jpeg) }
                    }
                    // 文字を大きくしている人にも、コメントが見える広さを残す
                    .frame(maxHeight: typeSize.isAccessibilitySize ? 100 : nil)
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
        .lineLimit(1)
        .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
        .frame(minHeight: 32)
        // 下の配置を動かさないように、重ねて出す
        .overlay(alignment: .bottomLeading) {
            ZStack {
                if session.isReconnecting { ReconnectingBalloon() }
            }
            .fixedSize(horizontal: false, vertical: true)
            .alignmentGuide(.bottom) { $0[.top] - 2 }
            .animation(Theme.spring, value: session.isReconnecting)
        }
        .onChange(of: session.isReconnecting) { _, isReconnecting in
            if isReconnecting { AccessibilityNotification.Announcement(ReconnectingBalloon.message).post() }
        }
    }

    @ViewBuilder
    private var banner: some View {
        if session.connection == .stopped {
            VStack(spacing: 8) {
                if isLiveElsewhere {
                    Text("ほかの端末から配信中です。このままコメントを見られます。")
                        .font(.footnote)
                        .foregroundStyle(Theme.secondary)
                }
                Button { Task { await session.start() } } label: { Label(startTitle, systemImage: "mic.fill") }
                    .buttonStyle(PrimaryStyle())
            }
        } else if session.needsPublish {
            Button("もう一度公開する", action: session.publishIfNeeded).buttonStyle(PrimaryStyle())
        } else if session.mic.isInterrupted {
            Label("電話などでマイクが止まっています。終わると自動で戻ります", systemImage: "exclamationmark.triangle.fill")
                .font(.footnote)
                .foregroundStyle(Theme.warning)
                .frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    private var isLiveElsewhere: Bool { session.live.isPushing && !session.hasStarted }

    private var startTitle: String {
        if isLiveElsewhere { return "この iPhone のマイクに切り替える" }
        return session.live.startedAt == nil ? "マイクで配信を始める" : "マイクで配信を再開"
    }

    private var controls: some View {
        HStack(alignment: .top) {
            screenButton
            Spacer()
            MuteButton(session: session)
            Spacer()
            Button { showsMenu = true } label: { ControlLabel(title: "メニュー", systemImage: "ellipsis") }
                .buttonStyle(PressableStyle())
        }
    }

    private var screenButton: some View {
        let isSharing = session.source == .screen
        return Button {
            Task { if isSharing { await session.stopSharingScreen() } else { await session.shareScreen() } }
        } label: {
            ControlLabel(
                title: isSharing ? "共有をやめる" : "画面を共有",
                systemImage: isSharing ? "rectangle.on.rectangle.slash" : "rectangle.on.rectangle",
                isActive: isSharing,
                isLoading: session.isSwitching
            )
        }
        .buttonStyle(PressableStyle())
        .disabled(session.isSwitching || session.connection == .stopped)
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
            Button("新しい配信へ", action: onClose).buttonStyle(PrimaryStyle())
        }
        .padding(20)
        .transition(.opacity)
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

/// 状態のバッジから出る吹き出し
private struct ReconnectingBalloon: View {
    static let message = "接続が切れたため、再接続しています…"

    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        HStack(spacing: 8) {
            ProgressView().tint(Theme.backgroundDeep).controlSize(.small)
            Text(Self.message).font(.footnote.bold()).foregroundStyle(Theme.backgroundDeep)
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 9)
        .padding(.top, BalloonShape.tail)
        .background(Theme.warning, in: BalloonShape())
        .shadow(color: .black.opacity(0.35), radius: 10, y: 4)
        .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
        .allowsHitTesting(false)
        // バッジから開くように見せる
        .transition(reduceMotion ? .opacity : .scale(scale: 0.95, anchor: .topLeading).combined(with: .opacity))
    }
}

/// 左上にしっぽがある角丸の四角
private struct BalloonShape: Shape {
    static let tail: CGFloat = 7

    func path(in rect: CGRect) -> Path {
        let box = CGRect(x: rect.minX, y: rect.minY + Self.tail, width: rect.width, height: rect.height - Self.tail)
        var path = Path(roundedRect: box, cornerRadius: 12)
        path.move(to: CGPoint(x: rect.minX + 20, y: box.minY))
        path.addLine(to: CGPoint(x: rect.minX + 28, y: rect.minY))
        path.addLine(to: CGPoint(x: rect.minX + 36, y: box.minY))
        path.closeSubpath()
        return path
    }
}

/// 声の大きさに合わせて輪が広がる。音が入っていることを、見るだけで確かめられる。
private struct MuteButton: View {
    @Bindable var session: LiveSession
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        VStack(spacing: 6) {
            Button { session.isMuted.toggle() } label: {
                Image(systemName: isMuted ? "mic.slash.fill" : "mic.fill")
                    .font(.system(size: 30, weight: .semibold))
                    .contentTransition(.symbolEffect(.replace))
                    .foregroundStyle(isMuted ? .white : Theme.backgroundDeep)
                    .frame(width: 84, height: 84)
                    .background(isMuted ? Theme.live : Theme.accent, in: .circle)
                    .background { if !isMuted, session.source == .microphone { ring } }
            }
            .buttonStyle(PressableStyle())
            .disabled(!session.hasMicrophone)
            .accessibilityLabel(isMuted ? "ミュートを解除" : "ミュート")
            Text(caption)
                .font(.caption2.bold())
                .foregroundStyle(isMuted ? Theme.live : Theme.secondary)
                .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
                .accessibilityHidden(true)
        }
        .sensoryFeedback(.impact, trigger: session.isMuted)
    }

    private var caption: String {
        guard session.hasMicrophone else { return "マイクはオフ" }
        return session.isMuted ? "ミュート中" : "マイク"
    }

    private var isMuted: Bool { session.isMuted || !session.hasMicrophone }

    private var ring: some View {
        TimelineView(.animation(minimumInterval: 1 / 30)) { _ in
            let level = session.mic.level.normalized
            Circle()
                .fill(Theme.accent.opacity(reduceMotion ? 0.15 + level * 0.35 : 0.25))
                .scaleEffect(reduceMotion ? 1.15 : 1 + level * 0.35)
        }
    }
}

/// 左右に置く丸いボタン。絵だけでは分かりにくいので名前も付ける
private struct ControlLabel: View {
    let title: String
    let systemImage: String
    var isActive = false
    var isLoading = false

    var body: some View {
        VStack(spacing: 6) {
            Group {
                if isLoading {
                    ProgressView()
                } else {
                    Image(systemName: systemImage).font(.title3.bold())
                }
            }
            .foregroundStyle(isActive ? Theme.backgroundDeep : .white)
            .frame(width: 56, height: 56)
            .background(isActive ? Theme.accent : Theme.surface, in: .circle)
            Text(title).font(.caption2.weight(.medium)).foregroundStyle(Theme.secondary).lineLimit(1)
        }
        .frame(width: 84)
        // 中央の大きいボタンと、円の中心を揃える
        .padding(.top, 14)
        .contentShape(.rect)
        .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
    }
}
