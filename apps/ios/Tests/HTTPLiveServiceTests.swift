import Foundation
import Synchronization
import Testing

@testable import KnzkLive

/// サーバーの代わりに返事をする
private final class StubServer: URLProtocol {
    struct Call: Equatable {
        let path: String
        let authorization: String?
    }

    private struct State {
        var calls: [Call] = []
        var respond: @Sendable (Call) -> (Int, String) = { _ in (500, "{}") }
    }

    private static let state = Mutex(State())

    static var calls: [Call] { state.withLock { $0.calls } }

    static func start(_ respond: @escaping @Sendable (Call) -> (Int, String)) {
        URLProtocol.registerClass(StubServer.self)
        state.withLock { $0 = State(respond: respond) }
    }

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func stopLoading() {}

    override func startLoading() {
        guard let url = request.url else { return }
        let call = Call(path: url.path(), authorization: request.value(forHTTPHeaderField: "Authorization"))
        let (status, body) = Self.state.withLock { state in
            state.calls.append(call)
            return state.respond(call)
        }
        let response = HTTPURLResponse(url: url, statusCode: status, httpVersion: nil, headerFields: nil)!
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: Data(body.utf8))
        client?.urlProtocolDidFinishLoading(self)
    }
}

@MainActor
@Suite(.serialized)
struct HTTPLiveServiceTests {
    private final class Events {
        var updated: [String] = []
        var expiredCount = 0
    }

    private let events = Events()

    private func makeService(_ provider: Provider = .mastodon) -> HTTPLiveService {
        let events = events
        return HTTPLiveService(
            account: Account(provider: provider, domain: "example.com", providerToken: "provider", liveToken: "old"),
            onUpdate: { events.updated.append($0.liveToken) },
            onExpired: { events.expiredCount += 1 }
        )
    }

    /// 古いトークンは期限切れで、更新には refresh を返す
    private func startServer(refresh: (Int, String)) {
        StubServer.start { call in
            if call.path.hasSuffix("/refresh") { return refresh }
            guard call.authorization == "Bearer new" else { return (401, "{}") }
            return (200, #"{ "current": 1, "sum": 2 }"#)
        }
    }

    @Test func 期限切れなら更新して送り直す() async throws {
        startServer(refresh: (200, #"{ "liveToken": "new" }"#))
        #expect(try await makeService().viewers(1) == ViewerCount(current: 1, sum: 2))
        #expect(events.updated == ["new"])
        #expect(events.expiredCount == 0)
        #expect(
            StubServer.calls.map(\.path) == ["/v1/lives/1/count", "/v1/auth/mastodon/refresh", "/v1/lives/1/count"])
    }

    @Test func 更新を断られたらログインを終える() async {
        startServer(refresh: (401, "{}"))
        await #expect(throws: ServiceError.self) { try await makeService().viewers(1) }
        #expect(events.expiredCount == 1)
    }

    @Test func 相手のサーバーが落ちているだけならログインを残す() async {
        startServer(refresh: (400, #"{ "errorCode": "invalid_response_from_provider" }"#))
        await #expect(throws: ServiceError.self) { try await makeService().viewers(1) }
        #expect(events.expiredCount == 0)
    }

    @Test func 入力からログイン先のサーバーを調べる() async throws {
        StubServer.start { _ in (200, #"{ "type": "mycroblog", "domain": "example.com" }"#) }
        let server = try await AuthAPI.server(for: "https://Example.com/@user")
        #expect(server == LoginServer(type: .mycroblog, domain: "example.com"))
        #expect(StubServer.calls.map(\.path) == ["/v1/auth/server"])
    }

    @Test func ログインできないサーバーなら理由を伝える() async {
        StubServer.start { _ in (422, #"{ "errorCode": "unsupported_server_version" }"#) }
        await #expect {
            try await AuthAPI.server(for: "example.com")
        } throws: { error in
            (error as? ServiceError)?.message.contains("2023.9.0") == true
        }
    }

    @Test func mycroblogへはサーバーから投稿する() async throws {
        StubServer.start { _ in (200, #"{ "success": true }"#) }
        let account = Account(provider: .mycroblog, domain: "example.com", providerToken: "a", liveToken: "b")
        try await FediversePost.send("hello", visibility: .everyone, account: account)
        #expect(StubServer.calls == [.init(path: "/v1/auth/mycroblog/statuses", authorization: nil)])
    }

    @Test func mycroblogの連携が切れていたらログインを終える() async {
        StubServer.start { $0.path.hasSuffix("/refresh") ? (403, "{}") : (401, "{}") }
        await #expect(throws: ServiceError.self) {
            try await makeService(.mycroblog).post("hello", visibility: .everyone)
        }
        #expect(events.expiredCount == 1)
    }

    @Test func ログアウトしたあとは送らない() async {
        startServer(refresh: (200, #"{ "liveToken": "new" }"#))
        let service = makeService()
        service.invalidate()
        await #expect(throws: CancellationError.self) { try await service.viewers(1) }
        #expect(StubServer.calls.isEmpty)
    }
}
