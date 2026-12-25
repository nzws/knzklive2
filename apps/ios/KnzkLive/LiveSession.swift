import Foundation
import Observation
import UIKit

enum BroadcastSource: String, Hashable {
    case microphone
    case screen
}

/// 1 回の配信。送信、コメント、視聴者数、操作をまとめて受け持つ。
@MainActor
@Observable
final class LiveSession: Identifiable {
    private(set) var live: Live
    let source: BroadcastSource
    /// 新しいものが最後
    private(set) var comments: [Comment] = []
    private(set) var users: [Int: User] = [:]
    private(set) var viewers: ViewerCount?
    private(set) var connection = Connection.stopped
    private(set) var isReceivingComments = false
    private(set) var isUploadingThumbnail = false
    private(set) var isEnded = false
    /// サーバーにはつながったが、視聴者に公開できていない
    private(set) var needsPublish = false
    var errorMessage: String?

    let mic: MicBroadcaster
    let log: BroadcastLog

    @ObservationIgnored private let service: any LiveService
    @ObservationIgnored private var announcement: String?
    @ObservationIgnored private var tasks: [Task<Void, Never>] = []
    @ObservationIgnored private var publishing: Task<Void, Never>?
    @ObservationIgnored private var loadingUsers: Set<Int> = []
    #if canImport(ScreenCaptureKit) && !targetEnvironment(simulator)
    @ObservationIgnored private lazy var screen = ScreenBroadcaster(log: log)
    #endif

    private static let maximumComments = 200

    nonisolated var id: ObjectIdentifier { ObjectIdentifier(self) }

    /// - Parameter announcement: 配信が始まったら投稿する文。`{url}` と `{hashtag}` を置き換える
    init(live: Live, source: BroadcastSource, service: any LiveService, announcement: String? = nil) {
        self.live = live
        self.source = source
        self.service = service
        self.announcement = announcement
        log = BroadcastLog()
        mic = MicBroadcaster(log: log)
        mic.onChange = { [weak self] in self?.connectionChanged($0) }
        tasks = [
            Task { [weak self] in await self?.receiveEvents() },
            Task { [weak self] in await self?.pollViewers() }
        ]
    }

    // MARK: 配信

    func start() async {
        guard !isEnded else { return }
        errorMessage = nil
        UIApplication.shared.isIdleTimerDisabled = true
        do {
            switch source {
            case .microphone:
                let service = self.service
                let id = live.id
                try await mic.start { try Self.publishURL(try await service.publishTarget(id)) }
            case .screen:
                try await startScreen()
            }
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    private func startScreen() async throws {
        #if canImport(ScreenCaptureKit) && !targetEnvironment(simulator)
        let target = try await service.publishTarget(live.id)
        screen.onChange = { [weak self] in self?.connectionChanged($0) }
        screen.start(BroadcastSettings(
            serverURL: target.serverURL, streamKey: target.streamKey,
            orientation: .landscape, videoBitRate: 2_000_000
        ))
        #else
        throw ServiceError(message: "画面の配信は実機でだけ使えます。")
        #endif
    }

    private static func publishURL(_ target: PublishTarget) throws -> URL {
        guard let url = URL(string: "\(target.serverURL)/\(target.streamKey)") else { throw URLError(.badURL) }
        return url
    }

    private func connectionChanged(_ connection: Connection) {
        self.connection = connection
        if connection == .live { publishIfNeeded() }
        #if canImport(ScreenCaptureKit) && !targetEnvironment(simulator)
        if source == .screen, connection == .stopped, !isEnded { errorMessage = screen.errorMessage }
        #endif
    }

    func publishIfNeeded() {
        guard live.startedAt == nil, publishing == nil else { return }
        needsPublish = false
        publishing = Task {
            await publish()
            publishing = nil
        }
    }

    /// 音や映像がサーバーに届いたのを確かめてから公開する
    private func publish() async {
        do {
            for _ in 0..<15 {
                live = try await service.live(live.id)
                if live.isPushing || live.startedAt != nil { break }
                try await Task.sleep(for: .seconds(1))
            }
            guard live.isPushing else { throw ServiceError(message: "配信がサーバーに届いていません。") }
            guard live.startedAt == nil, !isEnded else { return }
            try await service.perform(.publish, on: live.id)
            live = try await service.live(live.id)
            log.write("配信を公開しました")
            UINotificationFeedbackGenerator().notificationOccurred(.success)
        } catch {
            guard !Task.isCancelled else { return }
            needsPublish = true
            errorMessage = "配信を公開できませんでした: \(error.localizedDescription)"
            return
        }
        await announce()
    }

    private func announce() async {
        guard let announcement, !announcement.isEmpty else { return }
        self.announcement = nil
        let text = announcement
            .replacingOccurrences(of: "{url}", with: live.publicUrl)
            .replacingOccurrences(of: "{hashtag}", with: live.hashtag.map { "#\($0)" } ?? "")
            .trimmingCharacters(in: .whitespacesAndNewlines)
        // 投稿に失敗しても配信は続ける
        await attempt { try await self.service.post(text, visibility: .everyone) }
    }

    func end() async {
        guard !isEnded else { return }
        // 先にサーバーへ伝える。失敗したら配信を続け、終わったつもりにさせない
        do {
            try await service.perform(.end, on: live.id)
        } catch {
            errorMessage = "配信を終了できませんでした: \(error.localizedDescription)"
            return
        }
        live.endedAt = Date()
        isEnded = true
        await close()
    }

    /// 配信枠は残したまま、この端末からの送信だけをやめる
    func close() async {
        UIApplication.shared.isIdleTimerDisabled = false
        tasks.forEach { $0.cancel() }
        tasks = []
        publishing?.cancel()
        await mic.stop()
        #if canImport(ScreenCaptureKit) && !targetEnvironment(simulator)
        if source == .screen { screen.stop() }
        #endif
    }

    // MARK: コメント

    private func receiveEvents() async {
        while !Task.isCancelled {
            do {
                for try await event in service.events(live.id, after: comments.last?.id ?? 0) { handle(event) }
            } catch let error as ServiceError {
                log.write(error.message)
            } catch {}
            isReceivingComments = false
            try? await Task.sleep(for: .seconds(2))
        }
    }

    private func handle(_ event: LiveEvent) {
        switch event {
        case .connected:
            isReceivingComments = true
        case .created(let new):
            let known = Set(comments.map(\.id))
            comments.append(contentsOf: new.filter { !known.contains($0.id) })
            comments.sort { $0.id < $1.id }
            comments.removeFirst(max(comments.count - Self.maximumComments, 0))
            Set(comments.map(\.userId)).forEach(loadUser)
        case .deleted(let id):
            comments.removeAll { $0.id == id }
        case .hidden(let id):
            if let index = comments.firstIndex(where: { $0.id == id }) { comments[index].isHidden = true }
        case .updated(let updated):
            live = updated
            if updated.endedAt != nil, !isEnded {
                // Web など別の場所から終了された
                isEnded = true
                Task { await close() }
            }
        }
    }

    private func loadUser(_ id: Int) {
        guard users[id] == nil, loadingUsers.insert(id).inserted else { return }
        Task {
            users[id] = try? await service.user(id)
            loadingUsers.remove(id)
        }
    }

    private func pollViewers() async {
        while !Task.isCancelled {
            if let count = try? await service.viewers(live.id) { viewers = count }
            try? await Task.sleep(for: .seconds(10))
        }
    }

    /// - Returns: 送れたら true
    func send(_ text: String, publicly: Bool) async -> Bool {
        await attempt {
            if publicly, let hashtag = self.live.hashtag {
                // サーバーがハッシュタグを見つけてコメントに取り込む
                try await self.service.post("\(text) #\(hashtag)", visibility: .home)
            } else {
                try await self.service.postComment(text, to: self.live.id)
            }
        }
    }

    func delete(_ comment: Comment) async {
        await attempt { try await self.service.deleteComment(comment.id, from: self.live.id) }
    }

    func hide(_ type: AutoModType, _ user: User) async {
        guard let value = type == .account ? user.account : user.domain else { return }
        await attempt { try await self.service.hide(type, value, tenantId: self.live.tenant.id) }
    }

    // MARK: 配信情報

    func setThumbnail(_ jpeg: Data) async {
        isUploadingThumbnail = true
        defer { isUploadingThumbnail = false }
        await attempt {
            let image = try await self.service.uploadThumbnail(jpeg, tenantId: self.live.tenant.id)
            try await self.service.update(self.live.id, LivePatch(
                config: .init(preferThumbnailType: "custom"), customThumbnailId: image.id
            ))
            self.live.thumbnail = image
        }
    }

    func update(title: String, description: String, sensitive: Bool) async -> Bool {
        await attempt {
            try await self.service.update(self.live.id, LivePatch(
                title: title, description: description, sensitive: sensitive
            ))
            self.live.title = title
            self.live.description = description
            self.live.sensitive = sensitive
        }
    }

    @discardableResult
    private func attempt(_ work: () async throws -> Void) async -> Bool {
        do {
            try await work()
            return true
        } catch {
            errorMessage = error.localizedDescription
            return false
        }
    }
}
