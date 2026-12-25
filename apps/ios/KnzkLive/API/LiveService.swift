import Foundation

/// アプリが使うサーバーの機能。画面の確認用に、サーバーなしで動く版 (DemoLiveService) もある。
@MainActor
protocol LiveService: AnyObject {
    func tenants() async throws -> [TenantEntry]
    func me() async throws -> User
    func user(_ id: Int) async throws -> User
    func create(_ live: NewLive) async throws -> Live
    func live(_ id: Int) async throws -> Live
    func update(_ id: Int, _ patch: LivePatch) async throws
    func uploadThumbnail(_ jpeg: Data, tenantId: Int) async throws -> RemoteImage
    func publishTarget(_ id: Int) async throws -> PublishTarget
    func perform(_ action: LiveAction, on id: Int) async throws
    func viewers(_ id: Int) async throws -> ViewerCount
    func postComment(_ content: String, to id: Int) async throws
    func deleteComment(_ commentId: Int, from id: Int) async throws
    func hide(_ type: AutoModType, _ value: String, tenantId: Int) async throws
    /// 切れると終わる。つなぎ直しは呼び出し側で行う
    func events(_ id: Int, after commentId: Int) -> AsyncThrowingStream<LiveEvent, Error>
    /// ログインに使った Mastodon / Misskey へ投稿する
    func post(_ text: String, visibility: PostVisibility) async throws
}
