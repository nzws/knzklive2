import Foundation
import Testing

@testable import KnzkLive

struct InputRuleTests {
    @Test func 長さはコードポイントで数える() {
        #expect(InputRule.title.problem(in: String(repeating: "あ", count: 100)) == nil)
        #expect(InputRule.title.problem(in: String(repeating: "あ", count: 101))?.contains("あと 1 文字") == true)
        // 見た目は 1 文字でも、サーバーは 7 文字として数える
        #expect(InputRule.title.problem(in: String(repeating: "👨‍👩‍👧‍👦", count: 15)) != nil)
        #expect(InputRule.description.problem(in: String(repeating: "a", count: 1000)) == nil)
        #expect(InputRule.description.problem(in: String(repeating: "a", count: 1001)) != nil)
    }

    @Test(arguments: ["", "KnzkLive", "雑談_配信", "ネコ・イヌ"])
    func 使えるハッシュタグ(_ text: String) {
        #expect(InputRule.hashtag.problem(in: text) == nil)
    }

    @Test(arguments: ["#knzk", "雑談 配信", "a-b", "🎉"])
    func 使えないハッシュタグ(_ text: String) {
        #expect(InputRule.hashtag.problem(in: text) != nil)
    }
}

struct AccountTests {
    @Test(arguments: [
        "example.com", " Example.com ", "https://example.com/@user", "@user@example.com", "user@example.com"
    ])
    func 入力からドメインを取り出す(_ input: String) {
        #expect(Account.domain(from: input) == "example.com")
    }

    @Test(arguments: ["", "localhost", "https://", "exa mple.com", "example.com:3000"])
    func ドメインではない入力は受け付けない(_ input: String) {
        #expect(Account.domain(from: input) == nil)
    }

    @Test func MisskeyのログインだけにcodeChallengeを付ける() throws {
        // RFC 7636 の例
        let verifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"
        func query(_ provider: Provider) -> [String: String] {
            let url = AuthAPI.loginURL(provider, domain: "example.com", state: "state", verifier: verifier)
            let items = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems ?? []
            return Dictionary(uniqueKeysWithValues: items.map { ($0.name, $0.value ?? "") })
        }
        #expect(query(.mastodon) == ["domain": "example.com", "state": "state"])
        #expect(query(.misskey)["codeChallenge"] == "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM")
    }
}

struct LiveSocketTests {
    private static let live = """
        {
          "id": 1, "userId": 2, "title": "雑談", "sensitive": false, "privacy": "Public", "isPushing": true,
          "startedAt": "2026-01-02T03:04:05.678Z", "publicUrl": "https://example.com/@a/1",
          "tenant": { "id": 3, "slug": "a" }
        }
        """

    private func decode(_ text: String) throws -> LiveEvent? { try LiveSocket.decode(Data(text.utf8)) }

    @Test func 配信の更新を読み取る() throws {
        guard case .updated(let live) = try decode(#"{ "type": "live:update", "data": \#(Self.live) }"#) else {
            Issue.record("更新として読み取れません")
            return
        }
        #expect(live.title == "雑談")
        #expect(live.tenant.name == "a")
        #expect(live.endedAt == nil)
        #expect(abs((live.startedAt?.timeIntervalSince1970 ?? 0) - 1_767_323_045.678) < 0.001)
    }

    @Test func コメントを読み取る() throws {
        let created = try decode(
            """
            {
              "type": "comment:created",
              "data": [
                { "id": 5, "userId": 2, "createdAt": "2026-01-02T03:04:05Z", "content": "a", "isHidden": false }
              ]
            }
            """)
        guard case .created(let comments) = created else {
            Issue.record("コメントとして読み取れません")
            return
        }
        #expect(comments.map(\.id) == [5])
        guard case .deleted(5) = try decode(#"{ "type": "comment:deleted", "data": { "id": 5 } }"#) else {
            Issue.record("削除として読み取れません")
            return
        }
    }

    @Test func 知らない種類は読み飛ばす() throws {
        #expect(try decode(#"{ "type": "unknown", "data": 1 }"#) == nil)
    }

    @Test func エラーを伝える() {
        #expect(throws: ServiceError.self) { try decode(#"{ "error": "forbidden_live" }"#) }
    }
}
