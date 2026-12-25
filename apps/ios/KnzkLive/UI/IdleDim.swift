import SwiftUI
import UIKit
import UIKit.UIGestureRecognizerSubclass

extension View {
    /// しばらく触らないと画面を暗くする。触ると戻る。
    ///
    /// マイクの配信中は自動ロックを止めているので、つけたままでも電池を使いすぎず、焼き付きにくいようにする。
    /// コメントは暗いままでも読める。
    /// - Parameter isEnabled: false の間は常に明るくする
    func dimsWhenIdle(_ isEnabled: Bool) -> some View { modifier(IdleDim(isEnabled: isEnabled)) }
}

private struct IdleDim: ViewModifier {
    let isEnabled: Bool

    @Environment(\.scenePhase) private var scenePhase
    // 覆いが読み上げの操作を妨げるので、暗くしない
    @Environment(\.accessibilityVoiceOverEnabled) private var isVoiceOverEnabled
    @State private var touches = 0
    @State private var isDimmed = false

    private struct Trigger: Equatable {
        let canDim: Bool
        let touches: Int
    }

    private var trigger: Trigger {
        Trigger(canDim: isEnabled && scenePhase == .active && !isVoiceOverEnabled, touches: touches)
    }

    func body(content: Content) -> some View {
        content
            .background { TouchObserver { touches += 1 } }
            .overlay {
                if isDimmed {
                    // 暗い間に触れても、下のボタンは押されない
                    Color.black.opacity(0.75)
                        .ignoresSafeArea()
                        .contentShape(.rect)
                        .onTapGesture { isDimmed = false }
                        .accessibilityHidden(true)
                        .transition(.opacity)
                }
            }
            .task(id: trigger) {
                withAnimation(.easeOut(duration: 0.2)) { isDimmed = false }
                guard trigger.canDim else { return }
                try? await Task.sleep(for: .seconds(60))
                guard !Task.isCancelled else { return }
                withAnimation(.easeInOut(duration: 1.5)) { isDimmed = true }
            }
    }
}

/// 画面のどこかに触れたことだけを知る。ほかの操作は妨げない
private struct TouchObserver: UIViewRepresentable {
    let onTouch: () -> Void

    func makeUIView(context: Context) -> ObserverView { ObserverView() }
    func updateUIView(_ view: ObserverView, context: Context) { view.recognizer.onTouch = onTouch }
    static func dismantleUIView(_ view: ObserverView, coordinator: ()) { view.detach() }

    final class ObserverView: UIView {
        let recognizer = TouchRecognizer()

        override func didMoveToWindow() {
            super.didMoveToWindow()
            detach()
            window?.addGestureRecognizer(recognizer)
        }

        func detach() { recognizer.view?.removeGestureRecognizer(recognizer) }
    }

    final class TouchRecognizer: UIGestureRecognizer {
        var onTouch: (() -> Void)?

        init() {
            super.init(target: nil, action: nil)
            cancelsTouchesInView = false
            delaysTouchesEnded = false
        }

        override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent) {
            onTouch?()
            // 触れたことが分かれば十分なので、すぐに降りてほかの操作に任せる
            state = .failed
        }
    }
}
