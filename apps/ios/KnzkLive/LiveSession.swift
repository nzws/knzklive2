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
    private(set) var source = BroadcastSource.microphone
    /// マイクから画面へ、または画面からマイクへ切り替えている途中
    private(set) var isSwitching = false
    /// 画面の選択時にマイクをオフにすると false になる
    private(set) var hasMicrophone = true
    /// 画面とマイクを切り替えても引き継ぐ
    var isMuted = false {
        didSet {
            guard isMuted != oldValue else { return }
            log.write(isMuted ? "ミュートしました" : "ミュートを解除しました")
            mic.isMuted = isMuted
            #if canImport(ScreenCaptureKit) && !targetEnvironment(simulator)
            screen.isMicrophoneMuted = isMuted
            #endif
        }
    }
    /// 新しいものが最後
    private(set) var comments: [Comment] = []
    private(set) var users: [Int: User] = [:]
    private(set) var viewers: ViewerCount?
    private(set) var connection = Connection.stopped {
        didSet { noticeOutage(from: oldValue) }
    }
    /// 配信できていたのに切れて、つなぎ直している
    private(set) var isReconnecting = false
    private(set) var isReceivingComments = false
    private(set) var isUploadingThumbnail = false
    private(set) var isEnded = false
    /// この端末から送ったことがある
    private(set) var hasStarted = false
    /// サーバーにはつながったが、視聴者に公開できていない
    private(set) var needsPublish = false
    var errorMessage: String?

    let mic: MicBroadcaster
    let log: BroadcastLog

    @ObservationIgnored private let service: any LiveService
    @ObservationIgnored private var announcement: String?
    @ObservationIgnored private let outage = OutageAlert()
    @ObservationIgnored private let activity = LiveActivityController()
    @ObservationIgnored private var tasks: [Task<Void, Never>] = []
    @ObservationIgnored private var publishing: Task<Void, Never>?
    @ObservationIgnored private var isReturningToMicrophone = false
    @ObservationIgnored private var loadingUsers: Set<Int> = []
    #if canImport(ScreenCaptureKit) && !targetEnvironment(simulator)
    @ObservationIgnored private lazy var screen = ScreenBroadcaster(log: log)
    #endif

    private static let maximumComments = 200

    nonisolated var id: ObjectIdentifier { ObjectIdentifier(self) }

    /// - Parameter announcement: 配信が始まったら投稿する文。`{url}` と `{hashtag}` を置き換える
    init(live: Live, service: any LiveService, announcement: String? = nil) {
        self.live = live
        self.service = service
        self.announcement = announcement
        log = BroadcastLog()
        mic = MicBroadcaster(log: log)
        mic.onChange = { [weak self] in self?.connectionChanged($0, from: .microphone) }
        tasks = [
            Task { [weak self] in await self?.receiveEvents() },
            Task { [weak self] in await self?.pollViewers() },
            Task { [weak self] in await self?.updateActivity() },
            logWhen(UIApplication.didEnterBackgroundNotification, "裏に回りました"),
            logWhen(UIApplication.willEnterForegroundNotification, "表に戻りました"),
            // ロックから数秒遅れて届く。パスコードがない端末では届かない
            logWhen(UIApplication.protectedDataWillBecomeUnavailableNotification, "画面がロックされました"),
            logWhen(UIApplication.protectedDataDidBecomeAvailableNotification, "画面のロックが解除されました")
        ]
    }

    /// 音や映像が止まったときに、何をしていたかをあとから確かめるための記録
    private func logWhen(_ name: Notification.Name, _ message: String) -> Task<Void, Never> {
        Task { [weak self] in
            for await _ in NotificationCenter.default.notifications(named: name).map({ _ in () }) {
                guard let self else { return }
                if self.connection != .stopped { self.log.write(message) }
            }
        }
    }

    // MARK: 配信

    /// マイクで配信を始める。切れたあとの再開にも使う
    func start() async {
        guard !isEnded else { return }
        errorMessage = nil
        hasStarted = true
        source = .microphone
        hasMicrophone = true
        // 効くのはこのアプリが表にいる間だけ
        UIApplication.shared.isIdleTimerDisabled = true
        let service = self.service
        let id = live.id
        await attempt {
            try await self.mic.start { try Self.publishURL(try await service.publishTarget(id)) }
            await OutageAlert.requestPermission()
        }
    }

    /// 画面の選択を開く。選ばれるまではマイクの配信を続け、やめたときもそのまま続ける
    func shareScreen() async {
        #if canImport(ScreenCaptureKit) && !targetEnvironment(simulator)
        guard !isEnded, !isSwitching, source == .microphone else { return }
        isSwitching = true
        await screen.waitUntilStopped()
        await attempt {
            let target = try await self.service.publishTarget(self.live.id)
            self.screen.onChange = { [weak self] in self?.connectionChanged($0, from: .screen) }
            self.screen.onPicked = { [weak self] in
                guard let self else { return }
                self.source = .screen
                self.connection = .connecting
                // 同じ送信先を使うので、先にマイクの送信を終わらせる
                await self.mic.stop()
            }
            self.screen.start(BroadcastSettings(
                serverURL: target.serverURL, streamKey: target.streamKey,
                orientation: .landscape, videoBitRate: 2_000_000
            ))
        }
        if screen.state == .idle {
            errorMessage = errorMessage ?? screen.errorMessage
            isSwitching = false
        }
        #else
        errorMessage = "画面の共有は実機でだけ使えます。"
        #endif
    }

    /// 画面の共有をやめて、マイクだけの配信に戻る
    func stopSharingScreen() async {
        #if canImport(ScreenCaptureKit) && !targetEnvironment(simulator)
        guard source == .screen, !isSwitching else { return }
        isSwitching = true
        isReturningToMicrophone = true
        screen.stop()
        await screen.waitUntilStopped()
        isReturningToMicrophone = false
        isSwitching = false
        await start()
        #endif
    }

    private static func publishURL(_ target: PublishTarget) throws -> URL {
        guard let url = URL(string: "\(target.serverURL)/\(target.streamKey)") else { throw URLError(.badURL) }
        return url
    }

    private func connectionChanged(_ connection: Connection, from source: BroadcastSource) {
        #if canImport(ScreenCaptureKit) && !targetEnvironment(simulator)
        if source == .screen {
            if connection == .live { hasMicrophone = screen.isMicrophoneEnabled }
            if connection != .connecting, !isReturningToMicrophone { isSwitching = false }
            if connection == .stopped, self.source == .screen, !isReturningToMicrophone {
                // ロックなどで止まった。次はマイクから再開できるようにする
                self.connection = .stopped
                self.source = .microphone
                hasMicrophone = true
                if !isEnded { errorMessage = screen.errorMessage }
                return
            }
        }
        #endif
        guard source == self.source else { return }
        // 切り替えの途中で止まるのは、配信が止まったわけではない
        self.connection = connection == .stopped && isSwitching ? .connecting : connection
        if connection == .live { publishIfNeeded() }
    }

    private func noticeOutage(from old: Connection) {
        guard connection != old else { return }
        // 自分で切り替えている間は、途切れても知らせない
        isReconnecting = connection == .connecting && old == .live && !isSwitching
        switch connection {
        case .live: outage.recovered()
        case .connecting: if isReconnecting { outage.disconnected() }
        case .stopped: outage.stopped()
        }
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
        outage.stopped()
        ToggleMuteIntent.action = nil
        await activity.end()
        await mic.stop()
        #if canImport(ScreenCaptureKit) && !targetEnvironment(simulator)
        screen.stop()
        await screen.waitUntilStopped()
        #endif
    }

    // MARK: ロック画面

    private var activityState: LiveActivityAttributes.ContentState {
        let status: LiveActivityAttributes.Status = switch connection {
        case .stopped: .stopped
        case .connecting: live.startedAt == nil || isSwitching ? .preparing : .reconnecting
        case .live: .live
        }
        return .init(
            status: status, isMuted: isMuted, hasMicrophone: hasMicrophone, isSharingScreen: source == .screen,
            startedAt: live.startedAt, viewers: viewers?.current
        )
    }

    /// 状態が変わるたびに、ロック画面の表示を合わせる
    private func updateActivity() async {
        await LiveActivityController.removeLeftovers()
        ToggleMuteIntent.action = { [weak self] in await self?.toggleMuteFromLockScreen() }
        let states = Observations { [weak self] in self?.activityState }
        for await state in states {
            guard !Task.isCancelled, let state else { return }
            await activity.show(state, title: live.title)
        }
    }

    private func toggleMuteFromLockScreen() async {
        guard connection != .stopped, hasMicrophone, !isEnded else { return }
        isMuted.toggle()
        // 戻る前に表示を変えておかないと、ボタンが古いまま見える
        await activity.show(activityState, title: live.title)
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
