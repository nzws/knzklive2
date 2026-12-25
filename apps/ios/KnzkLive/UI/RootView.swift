import SwiftUI

struct RootView: View {
    @Environment(AccountStore.self) private var store
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    /// 起動したときだけロゴを見せる。未ログインならログイン画面が同じ動きから始まる
    @State private var showsSplash = true

    var body: some View {
        ZStack {
            Theme.backdrop
            if let service = store.service {
                HomeView(service: service)
                    .id(ObjectIdentifier(service))
                    .transition(.opacity)
                // 待つ間に、下の画面の読み込みを進めておく
                if showsSplash {
                    splash
                        .transition(reduceMotion ? .opacity : .opacity.combined(with: .scale(scale: 1.08)))
                        .zIndex(1)
                }
            } else {
                SignInView()
                    .transition(.opacity)
            }
        }
        .animation(Theme.spring, value: store.service == nil)
        .task {
            try? await Task.sleep(for: .seconds(1.2))
            hideSplash()
        }
    }

    private var splash: some View {
        ZStack {
            Theme.backdrop
            Logo().frame(height: 176)
        }
        .contentShape(.rect)
        .onTapGesture(perform: hideSplash)
    }

    private func hideSplash() {
        withAnimation(Theme.spring) { showsSplash = false }
    }
}
