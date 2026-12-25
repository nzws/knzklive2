import AuthenticationServices
import SwiftUI

struct SignInView: View {
    @Environment(AccountStore.self) private var store
    @Environment(\.webAuthenticationSession) private var webAuthenticationSession
    @AppStorage("mastodonServer") private var mastodonServer = ""
    @AppStorage("misskeyServer") private var misskeyServer = ""
    /// ドメインを聞いている相手
    @State private var asking: Provider?
    @State private var loading: Provider?
    @State private var errorMessage: String?
    #if DEBUG
    @State private var showsDemo = false
    #endif

    var body: some View {
        VStack(spacing: 0) {
            Spacer()
            Logo().frame(height: 176)
            Text("KnzkLive: Streamers")
                .font(.headline)
                .foregroundStyle(Color(hex: 0x5A6880))
                .padding(.top, 28)
            VStack(spacing: 12) {
                ForEach(Provider.allCases) { button($0) }
            }
            .padding(.top, 48)
            Spacer()
            #if DEBUG
            Button("サーバーなしで試す (開発用)") { showsDemo = true }
                .font(.footnote)
                .padding(.bottom, 12)
            #endif
        }
        .frame(maxWidth: 360)
        .padding(.horizontal, 32)
        .frame(maxWidth: .infinity)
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

    private func button(_ provider: Provider) -> some View {
        Button { asking = provider } label: {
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
