import SwiftUI

/// 状態のバッジから出る吹き出し。切れたことと、画面をロックしたときの動きを伝える。
struct StatusBalloon: View {
    let session: LiveSession

    @Environment(\.scenePhase) private var scenePhase
    @State private var lockHint: BroadcastSource?

    private struct HintTimer: Equatable {
        let hint: BroadcastSource?
        let isActive: Bool
    }

    var body: some View {
        ZStack {
            // 切れていることのほうが大事なので、先に見せる
            if session.isReconnecting {
                Balloon(message: Self.reconnecting, color: Theme.warning) {
                    ProgressView().tint(Theme.backgroundDeep).controlSize(.small)
                }
                .allowsHitTesting(false)
            } else if let lockHint {
                Balloon(message: Self.message(for: lockHint), color: Theme.accent) {
                    Image(systemName: lockHint == .microphone ? "lock.fill" : "lock.trianglebadge.exclamationmark.fill")
                }
                .id(lockHint)
                .onTapGesture { self.lockHint = nil }
            }
        }
        .fixedSize(horizontal: false, vertical: true)
        .alignmentGuide(.bottom) { $0[.top] - 2 }
        .animation(Theme.spring, value: session.isReconnecting)
        .animation(Theme.spring, value: lockHint)
        .onChange(of: liveSource, initial: true) { _, source in
            lockHint = source
            if let source { announce(Self.message(for: source)) }
        }
        .onChange(of: session.isReconnecting) { _, isReconnecting in
            if isReconnecting { announce(Self.reconnecting) }
        }
        // ほかのアプリを見ている間は数えず、戻ってきてから読めるようにする
        .task(id: HintTimer(hint: lockHint, isActive: scenePhase == .active)) {
            guard lockHint != nil, scenePhase == .active else { return }
            try? await Task.sleep(for: .seconds(8))
            guard !Task.isCancelled else { return }
            lockHint = nil
        }
    }

    /// 公開されて配信中のときの送り方。つなぎ直しても変わらないので、始めたときと切り替えたときだけ知らせられる
    private var liveSource: BroadcastSource? {
        guard session.live.startedAt != nil, !session.isSwitching else { return nil }
        return session.connection == .live || session.isReconnecting ? session.source : nil
    }

    private static let reconnecting = "接続が切れたため、再接続しています…"

    private static func message(for source: BroadcastSource) -> String {
        switch source {
        case .microphone: "マイクのみの配信は、画面をロックしても続きます"
        case .screen: "画面の共有中にロックすると、配信が切れます"
        }
    }

    private func announce(_ message: String) { AccessibilityNotification.Announcement(message).post() }
}

private struct Balloon<Icon: View>: View {
    let message: String
    let color: Color
    @ViewBuilder let icon: Icon

    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        HStack(spacing: 8) {
            icon
            Text(message)
        }
        .font(.footnote.bold())
        .foregroundStyle(Theme.backgroundDeep)
        .padding(.horizontal, 12)
        .padding(.vertical, 9)
        .padding(.top, BalloonShape.tail)
        .background(color, in: BalloonShape())
        .contentShape(.rect)
        .shadow(color: .black.opacity(0.35), radius: 10, y: 4)
        .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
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
