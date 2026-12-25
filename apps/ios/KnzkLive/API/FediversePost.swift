import Foundation

enum FediversePost {
    static func send(_ text: String, visibility: PostVisibility, account: Account) async throws {
        guard let base = URL(string: "https://\(account.domain)") else { throw URLError(.badURL) }
        var request: URLRequest
        var body = ["visibility": visibility == .everyone ? "public" : "home"]
        var token: String?
        switch account.provider {
        case .mastodon:
            request = URLRequest(url: base.appending(path: "api/v1/statuses"))
            body["status"] = text
            if visibility == .home { body["visibility"] = "unlisted" }
            token = account.providerToken
        case .misskey:
            request = URLRequest(url: base.appending(path: "api/notes/create"))
            body["text"] = text
            body["i"] = account.providerToken
        case .mycroblog:
            // トークンはサーバーが持っているので、サーバーから投稿してもらう
            request = URLRequest(url: AppConfig.apiURL.appending(path: "v1/auth/mycroblog/statuses"))
            body["domain"] = account.domain
            body["token"] = account.providerToken
            body["text"] = text
            if visibility == .home { body["visibility"] = "unlisted" }
        }
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try JSON.encoder.encode(body)
        do {
            _ = try await HTTP.data(request, token: token)
        } catch let error as HTTP.StatusError where !(account.provider == .mycroblog && error.status == 401) {
            throw ServiceError(message: "\(account.domain) へ投稿できませんでした (\(error.status))")
        }
    }
}
