import Foundation
import Observation
import Security

@MainActor
@Observable
final class AccountStore {
    private(set) var account: Account?
    private(set) var service: (any LiveService)?
    /// ログインするたびに変わる。前のログインの通信があとから終わっても、いまの状態を書き換えさせない
    private var sessionID = UUID()
    private var revoking: Task<Void, Never>?
    /// 開いている配信。ログアウトなどで画面がなくなるときに、声が流れ続けないように止める
    @ObservationIgnored weak var session: LiveSession?

    init() {
        if let account = Keychain.load() { use(account) }
        #if DEBUG
        // ログイン済みで起動したときの動きを確かめられるように、開発用の設定も残す
        if account == nil, let saved = UserDefaults.standard.stringArray(forKey: Self.demoKey), saved.count == 2 {
            useDemo(publishTo: PublishTarget(serverURL: saved[0], streamKey: saved[1]))
        }
        #endif
    }

    /// - Parameter authenticate: ログイン画面を開き、戻ってきた URL を返す
    func signIn(
        server input: String,
        authenticate: (URL) async throws -> URL
    ) async throws {
        let previous = sessionID
        let server = try await AuthAPI.server(for: input)
        let (provider, domain) = (server.type, server.domain)
        let state = Data.random(32).base64URL
        let verifier = Data.random(32).base64URL
        let callback = try await authenticate(
            AuthAPI.loginURL(provider, domain: domain, state: state, verifier: verifier)
        )
        let items = URLComponents(url: callback, resolvingAgainstBaseURL: false)?.queryItems ?? []
        func value(_ name: String) -> String? { items.first { $0.name == name }?.value }

        switch value("error") {
        case nil: break
        case "access_denied": throw CancellationError()
        case "server_not_found":
            throw ServiceError(message: AuthAPI.serverMessage("server_not_found"))
        case "unsupported_server":
            throw ServiceError(message: "このサーバーではログインできません。")
        default: throw ServiceError(message: "ログインできませんでした。")
        }
        // この端末で始めたログインの結果だけを受け付ける
        guard value("state") == state, value("domain")?.lowercased() == domain, let code = value("code") else {
            throw ServiceError(message: "ログインを確認できませんでした。もう一度お試しください。")
        }
        // 同じアカウントでは同じトークンが返ることがあり、前のログアウトがあとから届くと無効になる
        await revoking?.value
        let account = try await AuthAPI.exchange(provider, domain: domain, code: code, verifier: verifier)
        guard sessionID == previous else { throw CancellationError() }
        Keychain.save(account)
        use(account)
    }

    func signOut() {
        if let account { revoking = Task { try? await AuthAPI.revoke(account) } }
        clear()
    }

    private func clear() {
        Keychain.delete()
        leaveService()
        account = nil
        service = nil
    }

    /// いまのログインで続いている処理を、すべて無効にする
    private func leaveService() {
        sessionID = UUID()
        (service as? HTTPLiveService)?.invalidate()
        if let session { Task { await session.close() } }
        session = nil
    }

    private func use(_ account: Account) {
        leaveService()
        let id = sessionID
        self.account = account
        service = HTTPLiveService(
            account: account,
            onUpdate: { [weak self] account in
                guard let self, self.sessionID == id else { return }
                Keychain.save(account)
                self.account = account
            },
            onExpired: { [weak self] in
                guard let self, self.sessionID == id else { return }
                self.clear()
            }
        )
    }

    #if DEBUG
    private static let demoKey = "demoTarget"

    func useDemo(publishTo target: PublishTarget) {
        UserDefaults.standard.set([target.serverURL, target.streamKey], forKey: Self.demoKey)
        leaveService()
        service = DemoLiveService(target: target)
    }

    func endDemo() {
        UserDefaults.standard.removeObject(forKey: Self.demoKey)
        guard account == nil else { return }
        leaveService()
        service = nil
    }
    #endif
}

private enum Keychain {
    private static let query: [CFString: Any] = [
        kSecClass: kSecClassGenericPassword,
        kSecAttrService: "me.knzk.live.account"
    ]

    static func load() -> Account? {
        var item: CFTypeRef?
        let request = query.merging([kSecReturnData: true]) { $1 }
        guard SecItemCopyMatching(request as CFDictionary, &item) == errSecSuccess, let data = item as? Data else {
            return nil
        }
        return try? JSONDecoder().decode(Account.self, from: data)
    }

    static func save(_ account: Account) {
        guard let data = try? JSONEncoder().encode(account) else { return }
        let values: [CFString: Any] = [
            kSecValueData: data,
            // ロック中の配信でも読めるようにする。バックアップや他の端末には移さない
            kSecAttrAccessible: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        ]
        if SecItemUpdate(query as CFDictionary, values as CFDictionary) == errSecItemNotFound {
            SecItemAdd(query.merging(values) { $1 } as CFDictionary, nil)
        }
    }

    static func delete() { SecItemDelete(query as CFDictionary) }
}
