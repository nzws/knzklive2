import AuthenticationServices
import CryptoKit
import Foundation
import Observation
import Security

enum AppConfig {
    static let webURL = URL(string: "https://live.knzk.me")!
    static let apiURL = URL(string: "https://knzklive-api.osage.moe")!

    static var isLocal: Bool { apiURL.scheme == "http" }

    /// 例: `1.0 (123) 9ca6c7c`。コミットはビルド時に渡されたときだけ付く
    static let version: String = {
        func value(_ key: String) -> String { Bundle.main.object(forInfoDictionaryKey: key) as? String ?? "" }
        return "\(value("CFBundleShortVersionString")) (\(value("CFBundleVersion"))) \(value("BuildCommit"))"
            .trimmingCharacters(in: .whitespaces)
    }()
}

enum Provider: String, Codable, CaseIterable, Identifiable {
    case mastodon
    case misskey

    var id: Self { self }
    var name: String { self == .mastodon ? "Mastodon" : "Misskey" }
}

struct Account: Codable, Equatable {
    var provider: Provider
    var domain: String
    /// Mastodon / Misskey への投稿に使う
    var providerToken: String
    var liveToken: String
}

/// ログインの通信
enum AuthAPI {
    static func loginURL(_ provider: Provider, domain: String, state: String, verifier: String) -> URL {
        var query = [URLQueryItem(name: "domain", value: domain), URLQueryItem(name: "state", value: state)]
        if provider == .misskey {
            let challenge = Data(SHA256.hash(data: Data(verifier.utf8))).base64URL
            query.append(URLQueryItem(name: "codeChallenge", value: challenge))
        }
        return url(provider, "login").appending(queryItems: query)
    }

    static func exchange(_ provider: Provider, domain: String, code: String, verifier: String) async throws -> Account {
        struct Response: Decodable {
            let mastodonToken: String?
            let misskeyToken: String?
            let liveToken: String
        }
        var body = ["domain": domain, "code": code]
        if provider == .misskey { body["codeVerifier"] = verifier }
        let response: Response = try await post(provider, "token", body)
        guard let token = provider == .mastodon ? response.mastodonToken : response.misskeyToken else {
            throw ServiceError(message: "ログインできませんでした。")
        }
        return Account(provider: provider, domain: domain, providerToken: token, liveToken: response.liveToken)
    }

    static func refresh(_ account: Account) async throws -> String {
        struct Response: Decodable { let liveToken: String }
        let body = ["domain": account.domain, "token": account.providerToken]
        return (try await post(account.provider, "refresh", body) as Response).liveToken
    }

    static func revoke(_ account: Account) async throws {
        struct Response: Decodable {}
        let body = [
            "domain": account.domain,
            "\(account.provider.rawValue)Token": account.providerToken,
            "liveToken": account.liveToken
        ]
        let _: Response = try await post(account.provider, "revoke", body)
    }

    private static func url(_ provider: Provider, _ path: String) -> URL {
        AppConfig.apiURL.appending(path: "v1/auth/\(provider.rawValue)/\(path)")
    }

    private static func post<Response: Decodable & SendableMetatype>(
        _ provider: Provider, _ path: String, _ body: [String: String]
    ) async throws -> Response {
        var request = URLRequest(url: url(provider, path))
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try JSON.encoder.encode(body)
        return try await HTTP.send(request)
    }
}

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
        _ provider: Provider,
        server: String,
        authenticate: (URL) async throws -> URL
    ) async throws {
        guard let domain = Self.domain(from: server) else {
            throw ServiceError(message: "サーバーのドメインを確認してください。")
        }
        let previous = sessionID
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
        case "unsupported_server":
            throw ServiceError(message: "このサーバーには対応していません。Misskey は 2023.9.0 以降が必要です。")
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

    /// `https://example.com/@user` や `@user@example.com` のような入力からドメインを取り出す
    static func domain(from input: String) -> String? {
        var text = input.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        if let range = text.range(of: "://") { text = String(text[range.upperBound...]) }
        text = text.split(separator: "/").first.map(String.init) ?? ""
        text = text.split(separator: "@").last.map(String.init) ?? ""
        guard text.contains("."), text.allSatisfy({ $0.isLetter || $0.isNumber || $0 == "." || $0 == "-" }) else {
            return nil
        }
        return text
    }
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

private extension Data {
    static func random(_ count: Int) -> Data {
        var generator = SystemRandomNumberGenerator()
        return Data((0..<count).map { _ in UInt8.random(in: .min ... .max, using: &generator) })
    }

    var base64URL: String {
        base64EncodedString()
            .replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
    }
}
