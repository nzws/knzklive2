import CryptoKit
import Foundation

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

enum Provider: String, Codable {
    case mastodon
    case misskey
    case mycroblog
}

struct Account: Codable, Equatable {
    var provider: Provider
    var domain: String
    /// ログインに使ったサーバーへの投稿に使う
    var providerToken: String
    var liveToken: String
}

/// ログイン先のサーバー
struct LoginServer: Decodable, Equatable {
    var type: Provider
    /// 実際にログインするサーバー。入力したドメインと違うことがある
    var domain: String
}

/// ログインの通信
enum AuthAPI {
    /// ログイン画面を開く前に、ログインできるサーバーかを確かめる。`https://example.com/@user` のような入力でもよい
    static func server(for input: String) async throws -> LoginServer {
        let url = AppConfig.apiURL.appending(path: "v1/auth/server")
            .appending(queryItems: [URLQueryItem(name: "domain", value: input)])
        do {
            return try await HTTP.send(URLRequest(url: url))
        } catch let error as HTTP.StatusError {
            throw ServiceError(message: serverMessage(error.code))
        }
    }

    private static func serverMessage(_ code: String?) -> String {
        switch code {
        case "invalid_request", "invalid_domain":
            "ドメインを確認してください。「example.com」のように入力します。"
        case "server_not_found":
            "サーバーが見つからないか、応答がありません。ドメインを確認してください。"
        case "unsupported_server":
            "ログインに対応したサーバーではありません。Mastodon・Misskey・mycroblog のアカウントがあるサーバーのドメインを入力してください。"
        case "unsupported_server_version":
            "このサーバーは Misskey のバージョンが古いため、ログインできません。2023.9.0 以降が必要です。"
        case "server_login_disabled":
            "このサーバーは、外部のアプリからのログインを許可していません。サーバーの管理者にお問い合わせください。"
        case "too_many_requests":
            "リクエストが多すぎます。しばらく待ってからもう一度お試しください。"
        default:
            "サーバーを確認できませんでした。もう一度お試しください。"
        }
    }

    static func loginURL(_ provider: Provider, domain: String, state: String, verifier: String) -> URL {
        var query = [URLQueryItem(name: "domain", value: domain), URLQueryItem(name: "state", value: state)]
        if provider != .mastodon {
            let challenge = Data(SHA256.hash(data: Data(verifier.utf8))).base64URL
            query.append(URLQueryItem(name: "codeChallenge", value: challenge))
        }
        return url(provider, "login").appending(queryItems: query)
    }

    static func exchange(_ provider: Provider, domain: String, code: String, verifier: String) async throws -> Account {
        struct Response: Decodable {
            let mastodonToken: String?
            let misskeyToken: String?
            let mycroblogToken: String?
            let liveToken: String
        }
        var body = ["domain": domain, "code": code]
        if provider != .mastodon { body["codeVerifier"] = verifier }
        let response: Response = try await post(provider, "token", body)
        let token =
            switch provider {
            case .mastodon: response.mastodonToken
            case .misskey: response.misskeyToken
            case .mycroblog: response.mycroblogToken
            }
        guard let token else {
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

extension Data {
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
