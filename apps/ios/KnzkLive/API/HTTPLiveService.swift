import Foundation

@MainActor
final class HTTPLiveService: LiveService {
    private(set) var account: Account
    private let onUpdate: (Account) -> Void
    /// ログインし直す以外に続けられないとき
    private let onExpired: () -> Void
    private var refreshing: Task<String, Error>?
    private var isInvalidated = false

    init(account: Account, onUpdate: @escaping (Account) -> Void, onExpired: @escaping () -> Void) {
        self.account = account
        self.onUpdate = onUpdate
        self.onExpired = onExpired
    }

    /// ログアウトしたあとに、更新したトークンで送り直さないようにする
    func invalidate() { isInvalidated = true }

    func tenants() async throws -> [TenantEntry] { try await request("GET", "tenants") }
    func me() async throws -> User { try await request("GET", "users/me") }
    func user(_ id: Int) async throws -> User { try await request("GET", "users/\(id)") }

    func create(_ live: NewLive) async throws -> Live {
        struct Response: Decodable { let live: Live }
        let response: Response = try await request("POST", "streams", body: try JSON.encoder.encode(live))
        return response.live
    }

    func live(_ id: Int) async throws -> Live {
        struct Response: Decodable { let live: Live }
        let response: Response = try await request("GET", "streams/\(id)")
        return response.live
    }

    func update(_ id: Int, _ patch: LivePatch) async throws {
        let _: Ignored = try await request("PATCH", "streams/\(id)", body: try JSON.encoder.encode(patch))
    }

    func uploadThumbnail(_ jpeg: Data, tenantId: Int) async throws -> RemoteImage {
        let boundary = "knzklive-\(UUID().uuidString)"
        var body = Data()
        body.append(
            Data("--\(boundary)\r\nContent-Disposition: form-data; name=\"tenantId\"\r\n\r\n\(tenantId)\r\n".utf8))
        body.append(
            Data(
                "--\(boundary)\r\nContent-Disposition: form-data; name=\"file\"; filename=\"thumbnail.jpg\"\r\nContent-Type: image/jpeg\r\n\r\n"
                    .utf8))
        body.append(jpeg)
        body.append(Data("\r\n--\(boundary)--\r\n".utf8))
        return try await request(
            "POST", "streams/thumbnail",
            body: body, contentType: "multipart/form-data; boundary=\(boundary)"
        )
    }

    func publishTarget(_ id: Int) async throws -> PublishTarget {
        struct Response: Decodable {
            struct RTMP: Decodable {
                let unsecure_url: String
                let secure_url: String?
                let streamKey: String
            }
            let rtmp: RTMP
        }
        let rtmp = (try await request("GET", "streams/\(id)/url") as Response).rtmp
        #if DEBUG
        // 手元のサーバーは TLS に対応していない
        let server = AppConfig.isLocal ? rtmp.unsecure_url : (rtmp.secure_url ?? rtmp.unsecure_url)
        #else
        guard let server = rtmp.secure_url else {
            throw ServiceError(message: "サーバーが安全な接続に対応していません。")
        }
        #endif
        return PublishTarget(serverURL: server, streamKey: rtmp.streamKey)
    }

    func perform(_ action: LiveAction, on id: Int) async throws {
        let _: Ignored = try await request(
            "POST", "streams/\(id)/action", body: try JSON.encoder.encode(["command": action.rawValue])
        )
    }

    func viewers(_ id: Int) async throws -> ViewerCount { try await request("GET", "lives/\(id)/count") }

    func postComment(_ content: String, to id: Int) async throws {
        let _: Ignored = try await request(
            "POST", "lives/\(id)/comments", body: try JSON.encoder.encode(["content": content])
        )
    }

    func deleteComment(_ commentId: Int, from id: Int) async throws {
        let _: Ignored = try await request(
            "DELETE", "lives/\(id)/comments",
            query: [URLQueryItem(name: "commentId", value: String(commentId))]
        )
    }

    func hide(_ type: AutoModType, _ value: String, tenantId: Int) async throws {
        let _: Ignored = try await request(
            "POST", "tenants/\(tenantId)/auto-mod",
            body: try JSON.encoder.encode(["type": type.rawValue, "value": value])
        )
    }

    func events(_ id: Int, after commentId: Int) -> AsyncThrowingStream<LiveEvent, Error> {
        var components = URLComponents(url: AppConfig.apiURL, resolvingAgainstBaseURL: false)!
        components.scheme = components.scheme == "http" ? "ws" : "wss"
        components.path = "/websocket/v1/live/\(id)"
        components.queryItems = [
            URLQueryItem(name: "token", value: account.liveToken),
            URLQueryItem(name: "commentAfter", value: String(commentId))
        ]
        return LiveSocket.events(components.url!)
    }

    func post(_ text: String, visibility: PostVisibility) async throws {
        do {
            try await FediversePost.send(text, visibility: visibility, account: account)
        } catch let error as HTTP.StatusError where error.status == 401 {
            // 連携が切れていれば、更新を断られてログインが終わる
            _ = try await refresh()
            guard !isInvalidated else { throw CancellationError() }
            try await FediversePost.send(text, visibility: visibility, account: account)
        }
    }

    // MARK: 通信

    private struct Ignored: Decodable {}

    private func request<Response: Decodable & SendableMetatype>(
        _ method: String,
        _ path: String,
        query: [URLQueryItem] = [],
        body: Data? = nil,
        contentType: String = "application/json"
    ) async throws -> Response {
        guard !isInvalidated else { throw CancellationError() }
        var url = AppConfig.apiURL.appending(path: "v1/\(path)")
        if !query.isEmpty { url.append(queryItems: query) }
        var request = URLRequest(url: url)
        request.httpMethod = method
        request.httpBody = body
        if body != nil { request.setValue(contentType, forHTTPHeaderField: "Content-Type") }
        do {
            return try await HTTP.send(request, token: account.liveToken)
        } catch let error as HTTP.StatusError where error.status == 401 {
            let token = try await refresh()
            guard !isInvalidated else { throw CancellationError() }
            return try await HTTP.send(request, token: token)
        }
    }

    /// 同時に期限切れになっても、更新は 1 回だけ行う
    private func refresh() async throws -> String {
        if let refreshing { return try await refreshing.value }
        let task = Task { try await AuthAPI.refresh(account) }
        refreshing = task
        defer { refreshing = nil }
        do {
            account.liveToken = try await task.value
            onUpdate(account)
            return account.liveToken
        } catch let error as HTTP.StatusError where [401, 403].contains(error.status) {
            onExpired()
            throw ServiceError(message: "ログインの期限が切れました。もう一度ログインしてください。")
        } catch let error as HTTP.StatusError where error.code == "invalid_response_from_provider" {
            // 相手のサーバーが一時的に落ちているだけかもしれないので、ログインは残す
            throw ServiceError(message: "\(account.domain) でログインを確かめられませんでした。時間をおいても直らないときは、ログアウトしてから、もう一度ログインしてください。")
        }
    }
}

enum JSON {
    static let encoder = JSONEncoder()

    static let decoder: JSONDecoder = {
        let decoder = JSONDecoder()
        let style = Date.ISO8601FormatStyle(includingFractionalSeconds: true)
        decoder.dateDecodingStrategy = .custom { decoder in
            let text = try decoder.singleValueContainer().decode(String.self)
            if let date = (try? style.parse(text)) ?? (try? Date(text, strategy: .iso8601)) { return date }
            throw DecodingError.dataCorrupted(.init(codingPath: decoder.codingPath, debugDescription: text))
        }
        return decoder
    }()
}

enum HTTP {
    struct StatusError: LocalizedError {
        let status: Int
        let code: String?
        let message: String?

        var errorDescription: String? { message ?? "サーバーでエラーが起きました (\(code ?? String(status)))" }
    }

    /// API はリダイレクトを返さない。返ってきても、トークンを別の場所へ送らない
    private final class RefuseRedirect: NSObject, URLSessionTaskDelegate {
        func urlSession(
            _ session: URLSession, task: URLSessionTask,
            willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest
        ) async -> URLRequest? { nil }
    }

    static func send<Response: Decodable & SendableMetatype>(_ request: URLRequest, token: String? = nil) async throws
        -> Response
    {
        try JSON.decoder.decode(Response.self, from: try await data(request, token: token))
    }

    static func data(_ request: URLRequest, token: String? = nil) async throws -> Data {
        var request = request
        if let token { request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization") }
        let (data, response) = try await URLSession.shared.data(for: request, delegate: RefuseRedirect())
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        guard (200..<300).contains(status) else {
            struct Body: Decodable { let errorCode: String?; let message: String? }
            let body = try? JSON.decoder.decode(Body.self, from: data)
            throw StatusError(status: status, code: body?.errorCode, message: body?.message)
        }
        return data
    }
}
