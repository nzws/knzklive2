import AuthenticationServices
import SwiftUI

struct SignInView: View {
    @Environment(AccountStore.self) private var store
    @Environment(\.webAuthenticationSession) private var webAuthenticationSession
    @AppStorage("signInServer") private var server = ""
    @AppStorage("signInProvider") private var provider = Provider.mastodon
    @State private var isLoading = false
    @State private var errorMessage: String?
    #if DEBUG
    @State private var showsDemo = false
    #endif

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 28) {
                VStack(alignment: .leading, spacing: 10) {
                    Image(systemName: "waveform")
                        .font(.system(size: 44, weight: .semibold))
                        .foregroundStyle(Theme.accent)
                        .accessibilityHidden(true)
                    Text("KnzkLive").font(.largeTitle.bold())
                    Text("いつものアカウントで、すぐに話し始められます。")
                        .foregroundStyle(Theme.secondary)
                }
                .padding(.top, 72)

                VStack(alignment: .leading, spacing: 16) {
                    Picker("サービス", selection: $provider) {
                        ForEach(Provider.allCases) { Text($0.name).tag($0) }
                    }
                    .pickerStyle(.segmented)

                    TextField("サーバー", text: $server, prompt: Text(provider == .mastodon ? "mastodon.social" : "misskey.io"))
                        .keyboardType(.URL)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .submitLabel(.go)
                        .onSubmit(signIn)
                        .padding(16)
                        .background(Theme.backgroundDeep, in: .rect(cornerRadius: 14))

                    Button(action: signIn) {
                        if isLoading { ProgressView().tint(Theme.backgroundDeep) } else { Text("ログイン") }
                    }
                    .buttonStyle(PrimaryStyle())
                    .disabled(server.isEmpty || isLoading)
                }
                .padding(20)
                .card()

                #if DEBUG
                Button("サーバーなしで試す (開発用)") { showsDemo = true }
                    .font(.footnote)
                    .frame(maxWidth: .infinity)
                #endif
            }
            .padding(20)
        }
        .scrollDismissesKeyboard(.interactively)
        .errorAlert($errorMessage)
        #if DEBUG
        .sheet(isPresented: $showsDemo) { DemoSettingsView() }
        #endif
    }

    private func signIn() {
        guard !isLoading, !server.isEmpty else { return }
        isLoading = true
        Task {
            defer { isLoading = false }
            do {
                try await store.signIn(provider, server: server) { url in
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
