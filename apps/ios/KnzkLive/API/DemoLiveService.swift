#if DEBUG
import Foundation

/// サーバーなしで画面と音声を確かめるための版。音声だけは指定した RTMP サーバーへ実際に送る。
@MainActor
final class DemoLiveService: LiveService {
    private let target: PublishTarget
    private var current: Live
    private var nextCommentId = 1
    private var continuation: AsyncThrowingStream<LiveEvent, Error>.Continuation?
    private static let tenant = Tenant(id: 1, slug: "demo", displayName: "デモ")
    private static let lines = [
        "こんばんは！", "音ちゃんと聞こえてるよ〜", "今日は何の話？", "www",
        "その話もっと詳しく聞きたい。前に言ってた旅行のやつも途中だったよね？あれ結局どうなったの",
        "サムネかわいい", "https://example.com/very/long/path/to/some/page?with=query&and=more", "おつ！"
    ]

    init(target: PublishTarget) {
        self.target = target
        current = Live(
            id: 1, userId: 1, startedAt: nil, endedAt: Date(), title: "デモ配信", description: nil,
            sensitive: false, privacy: .everyone, hashtag: nil, watchingSumCount: 0, isPushing: false,
            publicUrl: "https://live.knzk.me/@demo/1", tenant: Self.tenant, thumbnail: nil
        )
    }

    func tenants() async throws -> [TenantEntry] { [TenantEntry(tenant: Self.tenant, recentLive: current)] }

    func me() async throws -> User { try await user(1) }

    func user(_ id: Int) async throws -> User {
        let names = ["配信者", "のん", "とても長い表示名を設定しているせいで一行に収まらない人", "K"]
        return User(
            id: id, account: "user\(id)@example.com", displayName: names[(id - 1) % names.count],
            avatarUrl: nil, url: "https://example.com/@user\(id)"
        )
    }

    func create(_ live: NewLive) async throws -> Live {
        current.title = live.title
        current.hashtag = live.hashtag.isEmpty ? nil : live.hashtag
        current.privacy = live.privacy
        current.sensitive = live.sensitive
        current.description = live.description.isEmpty ? nil : live.description
        current.config = .init(
            preferThumbnailType: live.config.preferThumbnailType,
            isRequiredFollowing: live.config.isRequiredFollowing,
            isRequiredFollower: live.config.isRequiredFollower
        )
        if live.customThumbnailId == nil { current.thumbnail = nil }
        current.startedAt = nil
        current.endedAt = nil
        current.isPushing = false
        return current
    }

    func live(_ id: Int) async throws -> Live { current }

    func update(_ id: Int, _ patch: LivePatch) async throws {
        if let title = patch.title { current.title = title }
        if let description = patch.description { current.description = description }
        if let config = patch.config { current.config?.preferThumbnailType = config.preferThumbnailType }
        if let sensitive = patch.sensitive { current.sensitive = sensitive }
        continuation?.yield(.updated(current))
    }

    func uploadThumbnail(_ jpeg: Data, tenantId: Int) async throws -> RemoteImage {
        try await Task.sleep(for: .seconds(1))
        let file = URL.temporaryDirectory.appending(path: "\(UUID().uuidString).jpg")
        try jpeg.write(to: file)
        current.thumbnail = RemoteImage(id: 1, publicUrl: file.absoluteString)
        return RemoteImage(id: 1, publicUrl: file.absoluteString)
    }

    func publishTarget(_ id: Int) async throws -> PublishTarget {
        current.isPushing = true
        return target
    }

    func perform(_ action: LiveAction, on id: Int) async throws {
        switch action {
        case .publish: current.startedAt = Date()
        case .end:
            current.endedAt = Date()
            current.isPushing = false
        }
        continuation?.yield(.updated(current))
    }

    func viewers(_ id: Int) async throws -> ViewerCount { ViewerCount(current: 12, sum: 345) }
    func postComment(_ content: String, to id: Int) async throws { add(content, userId: 1) }
    func deleteComment(_ commentId: Int, from id: Int) async throws { continuation?.yield(.deleted(commentId)) }
    func hide(_ type: AutoModType, _ value: String, tenantId: Int) async throws {}
    func post(_ text: String, visibility: PostVisibility) async throws {}

    func events(_ id: Int, after commentId: Int) -> AsyncThrowingStream<LiveEvent, Error> {
        AsyncThrowingStream { continuation in
            self.continuation = continuation
            continuation.yield(.connected)
            let task = Task { @MainActor in
                while !Task.isCancelled {
                    try? await Task.sleep(for: .seconds(2.5))
                    self.add(Self.lines[self.nextCommentId % Self.lines.count], userId: 2 + self.nextCommentId % 5)
                }
            }
            continuation.onTermination = { _ in task.cancel() }
        }
    }

    private func add(_ content: String, userId: Int) {
        let comment = Comment(id: nextCommentId, userId: userId, createdAt: Date(), content: content, isHidden: false)
        nextCommentId += 1
        continuation?.yield(.created([comment]))
    }
}
#endif
