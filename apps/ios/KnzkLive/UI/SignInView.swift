import AuthenticationServices
import SwiftUI

struct SignInView: View {
    @Environment(AccountStore.self) private var store
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.webAuthenticationSession) private var webAuthenticationSession
    @AppStorage("mastodonServer") private var mastodonServer = ""
    @AppStorage("misskeyServer") private var misskeyServer = ""
    /// はじめはロゴだけを中央に出し、そのあとボタンを出す
    @State private var isRevealed = false
    /// ドメインを聞いている相手
    @State private var asking: Provider?
    @State private var loading: Provider?
    @State private var errorMessage: String?
    #if DEBUG
    @State private var showsDemo = false
    #endif

    var body: some View {
        VStack(spacing: 0) {
            Logo()
                .frame(height: 176)
                .contentShape(.rect)
                .onTapGesture { if isRevealed { switchIcon() } else { showControls() } }
            // 増えた分だけロゴが上へ動き、全体が中央に揃う
            if isRevealed {
                Text("KnzkLive: Streamers")
                    // 字間を広げるなら、高さの揃う大文字のほうがまとまって見える
                    .textCase(.uppercase)
                    .font(.footnote.weight(.semibold))
                    .tracking(4)
                    // 最後の文字の後ろにも間隔が付くので、その分だけ右へ寄せて中央に揃える
                    .padding(.leading, 4)
                    .lineLimit(1)
                    .minimumScaleFactor(0.5)
                    .foregroundStyle(Color(hex: 0x5A6880))
                    .padding(.top, 32)
                    .transition(Self.reveal(delay: 0.2))
                VStack(spacing: 12) {
                    ForEach(Provider.allCases) { button($0) }
                }
                .padding(.top, 48)
                .transition(Self.reveal(delay: 0.3))
            }
        }
        .frame(maxHeight: .infinity)
        .overlay(alignment: .bottom) {
            if isRevealed {
                VStack(spacing: 12) {
                    #if DEBUG
                    Button("サーバーなしで試す (開発用)") { showsDemo = true }.font(.footnote)
                    #endif
                    Text(AppConfig.version)
                        .font(.caption2.monospaced())
                        .foregroundStyle(Color(hex: 0x5A6880))
                }
                .padding(.bottom, 8)
                .transition(Self.reveal(delay: 0.4))
            }
        }
        // これより大きいと、小さい iPhone で下の番号とボタンが重なる
        .dynamicTypeSize(...DynamicTypeSize.accessibility1)
        .frame(maxWidth: 360)
        .padding(.horizontal, 32)
        .frame(maxWidth: .infinity)
        .contentShape(.rect)
        // 待たずに進みたい人は、どこかに触れれば先へ進める
        .onTapGesture(perform: showControls)
        .task {
            // ロゴが出そろってから、ひと呼吸おく
            try? await Task.sleep(for: .seconds(reduceMotion ? 0.3 : 1.5))
            showControls()
        }
        .alert(
            "\(asking?.name ?? "") のサーバー",
            isPresented: Binding(get: { asking != nil }, set: { if !$0 { asking = nil } }),
            presenting: asking
        ) { provider in
            TextField(provider == .mastodon ? "mastodon.social" : "misskey.io", text: server(provider))
                .keyboardType(.URL)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
            Button("キャンセル", role: .cancel) {}
            Button("ログイン") { signIn(provider) }
        } message: { _ in
            Text("アカウントがあるサーバーのドメインを入力してください。")
        }
        .errorAlert($errorMessage)
        #if DEBUG
        .sheet(isPresented: $showsDemo) { DemoSettingsView() }
        #endif
    }

    private func showControls() {
        guard !isRevealed else { return }
        withAnimation(.spring(duration: 0.7, bounce: 0)) { isRevealed = true }
    }

    private func switchIcon() {
        Task {
            do { try await switchHiddenIcon() } catch {
                errorMessage = "アイコンを変更できませんでした: \(error.localizedDescription)"
            }
        }
    }

    private static func reveal(delay: Double) -> AnyTransition {
        .opacity.combined(with: .offset(y: 12)).animation(.spring(duration: 0.5, bounce: 0).delay(delay))
    }

    private func button(_ provider: Provider) -> some View {
        Button {
            asking = provider
        } label: {
            Group {
                if loading == provider { ProgressView() } else { Text("Login with \(provider.name)") }
            }
            .font(.headline)
            .foregroundStyle(.white)
            .frame(maxWidth: .infinity, minHeight: 54)
            .background(Theme.surface, in: .rect(cornerRadius: 16))
            .overlay(RoundedRectangle(cornerRadius: 16).strokeBorder(Theme.border))
            .contentShape(.rect(cornerRadius: 16))
        }
        .buttonStyle(PressableStyle())
        .disabled(loading != nil)
    }

    private func server(_ provider: Provider) -> Binding<String> {
        provider == .mastodon ? $mastodonServer : $misskeyServer
    }

    private func signIn(_ provider: Provider) {
        guard loading == nil else { return }
        loading = provider
        Task {
            defer { loading = nil }
            do {
                try await store.signIn(provider, server: server(provider).wrappedValue) { url in
                    // 戻り先のドメインとこのアプリの対応を iOS が確かめるので、結果が他のアプリに渡らない
                    try await webAuthenticationSession.authenticate(
                        using: url,
                        callback: .https(host: AppConfig.webURL.host()!, path: "/auth/callback"),
                        additionalHeaderFields: [:]
                    )
                }
            } catch is CancellationError {
            } catch let error as ASWebAuthenticationSessionError where error.code == .canceledLogin {
                // iOS は、アプリとサイトの対応を確かめられなかったときも「キャンセル」として返し、理由だけを添える
                let info = (error as NSError).userInfo
                if let reason = info[NSLocalizedFailureReasonErrorKey] ?? info[NSDebugDescriptionErrorKey] {
                    print("Sign-in could not start: \(reason)")
                    errorMessage = "ログイン画面を開けませんでした。アプリを入れ直してから、もう一度お試しください。"
                }
            } catch {
                errorMessage = error.localizedDescription
            }
        }
    }
}

#if DEBUG
private struct DemoSettingsView: View {
    @Environment(AccountStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    @AppStorage("serverURL") private var serverURL = "rtmp://"
    @State private var streamKey = "test"

    var body: some View {
        NavigationStack {
            Form {
                TextField("サーバー", text: $serverURL).keyboardType(.URL)
                TextField("ストリームキー", text: $streamKey)
            }
            .textInputAutocapitalization(.never)
            .autocorrectionDisabled()
            .navigationTitle("開発用")
            .toolbar {
                Button("始める") {
                    let server = serverURL.trimmingCharacters(in: CharacterSet(charactersIn: " /"))
                    store.useDemo(publishTo: PublishTarget(serverURL: server, streamKey: streamKey))
                    dismiss()
                }
            }
        }
        .presentationDetents([.medium])
    }
}
#endif
