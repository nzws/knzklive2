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
