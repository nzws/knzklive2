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
    private(set) var live: Live {
        didSet { if live.startedAt != nil, needsPublish { needsPublish = false } }
    }
    private(set) var source = BroadcastSource.microphone
    /// マイクから画面へ、または画面からマイクへ切り替えている途中
    private(set) var isSwitching = false
    private var isReturningToMicrophone = false
    /// つながるのを待っている間も、やめてマイクに戻れる
    var canStopSharingScreen: Bool { source == .screen && !isReturningToMicrophone }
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
    @ObservationIgnored private var isClosed = false
    @ObservationIgnored private var isEnding = false
    @ObservationIgnored private var closing: Task<Void, Never>?
    @ObservationIgnored private var thumbnailRevision = 0
    /// 音の設定はアプリで 1 つなので、前の配信の後片付けが済むまで次を始めない
    private static var lastClosing: Task<Void, Never>?
    /// ロック画面のボタンで操作する配信
    private static weak var current: LiveSession?
    /// 配信情報が変わるたびに進める。古い応答で上書きしないため
    @ObservationIgnored private var revision = 0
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
        await Self.lastClosing?.value
        guard !isEnded, !isClosed else { return }
        errorMessage = nil
        hasStarted = true
        source = .microphone
        hasMicrophone = true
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
        guard !isEnded, !isClosed else {
            isSwitching = false
            return
        }
        screen.onChange = { [weak self] in self?.connectionChanged($0, from: .screen) }
        screen.onPicked = { [weak self] in
            guard let self, !self.isClosed else { return }
            self.source = .screen
            self.connection = .connecting
            // 同じ送信先を使うので、先にマイクの送信を終わらせる
            await self.mic.stop()
        }
        let service = self.service
        let id = live.id
        screen.start(BroadcastSettings(orientation: .landscape, videoBitRate: 2_000_000)) {
            try Self.publishURL(try await service.publishTarget(id))
        }
        #else
        errorMessage = "画面の共有は実機でだけ使えます。"
        #endif
    }

    /// 画面の共有をやめて、マイクだけの配信に戻る
    func stopSharingScreen() async {
        #if canImport(ScreenCaptureKit) && !targetEnvironment(simulator)
        guard canStopSharingScreen else { return }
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
        // 後片付けの途中の変化で、次の配信の設定を変えない
        guard !isClosed else { return }
        #if canImport(ScreenCaptureKit) && !targetEnvironment(simulator)
        if source == .screen {
            if connection == .live { hasMicrophone = screen.isMicrophoneEnabled }
            if connection != .connecting, !isReturningToMicrophone { isSwitching = false }
            // 画面を選ぶ前に失敗した。マイクの配信は続いている
            if connection == .stopped, self.source == .microphone, let message = screen.errorMessage {
                errorMessage = message
            }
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
        // 配信していない間は、ふつうに画面を消す。効くのはこのアプリが表にいる間だけ
        UIApplication.shared.isIdleTimerDisabled = connection != .stopped
        // 自分で切り替えている間は、途切れても知らせない。画面を選んでいる間は、まだマイクの配信が続いている
        isReconnecting = connection == .connecting && old == .live && !(isSwitching && source == .screen)
        switch connection {
        case .live: outage.recovered()
        case .connecting: if isReconnecting { outage.disconnected() }
        case .stopped: outage.stopped()
        }
    }

    func publishIfNeeded() {
        guard live.startedAt == nil, publishing == nil, !isEnding else { return }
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
                try await refresh()
                if live.isPushing || live.startedAt != nil || isEnding { break }
                try await Task.sleep(for: .seconds(1))
            }
            guard live.startedAt == nil, !isEnded, !isEnding else { return }
            guard live.isPushing else { throw ServiceError(message: "配信がサーバーに届いていません。") }
            try await service.perform(.publish, on: live.id)
            log.write("配信を公開しました")
            UINotificationFeedbackGenerator().notificationOccurred(.success)
        } catch {
            guard !Task.isCancelled else { return }
            // 別の場所で公開されていれば、失敗ではない
            try? await refresh()
            guard live.startedAt == nil, !isEnded, !isEnding else { return }
            needsPublish = true
            errorMessage = "配信を公開できませんでした: \(error.localizedDescription)"
            return
        }
        // ここで失敗しても、公開はできている
        try? await refresh()
        if live.startedAt == nil {
            revision += 1
            live.startedAt = Date()
        }
        Task { await announce() }
    }

    /// 配信情報を取り直す
    private func refresh() async throws {
        for _ in 0..<3 {
            let previous = revision
            let latest = try await service.live(live.id)
            guard !isClosed else { return }
            // 待っている間に別の更新があったら、どちらが新しいか分からないので取り直す
            guard previous == revision else { continue }
            revision += 1
            live = latest
            return closeIfEnded()
        }
    }

    /// Web など別の場所から終了された
    private func closeIfEnded() {
        guard live.endedAt != nil, !isEnded, !isClosed else { return }
        isEnded = true
        Task { await close() }
    }

    private func announce() async {
        guard let announcement, !announcement.isEmpty, !isEnded, !isEnding, !isClosed else { return }
        self.announcement = nil
        let text =
            announcement
            .replacingOccurrences(of: "{url}", with: live.publicUrl)
            .replacingOccurrences(of: "{hashtag}", with: live.hashtag.map { "#\($0)" } ?? "")
            .trimmingCharacters(in: .whitespacesAndNewlines)
        // 投稿に失敗しても配信は続ける
        await attempt { try await self.service.post(text, visibility: .everyone) }
    }

    func end() async {
        guard !isEnded, !isEnding else { return }
        isEnding = true
        defer { isEnding = false }
        // 公開があとから届くと、終わった配信が始まったことになる
        // 通信が止まっているときは待ち続けない
        if let publishing { try? await withoutGettingStuck(limit: .seconds(5)) { await publishing.value } }
        // 先にサーバーへ伝える。失敗したら配信を続け、終わったつもりにさせない
        do {
            let service = self.service
            let id = live.id
            try await withoutGettingStuck(limit: .seconds(15)) { try await service.perform(.end, on: id) }
        } catch {
            // 終了できたのに、返事だけが届かなかったことがある
            try? await withoutGettingStuck(limit: .seconds(5)) { try await self.refresh() }
            if isEnded { return }
            errorMessage = "配信を終了できませんでした: \(error.localizedDescription)"
            if live.startedAt == nil, connection == .live { needsPublish = true }
            return
        }
        live.endedAt = live.endedAt ?? Date()
        isEnded = true
        await close()
    }

    /// 配信枠は残したまま、この端末からの送信だけをやめる
    func close() async {
        if let closing { return await closing.value }
        isSwitching = false
        connection = .stopped
        isClosed = true
        tasks.forEach { $0.cancel() }
        tasks = []
        publishing?.cancel()
        outage.stopped()
        if Self.current === self { ToggleMuteIntent.action = nil }
        let previous = Self.lastClosing
        let task = Task {
            #if canImport(ScreenCaptureKit) && !targetEnvironment(simulator)
            // 後片付けの間に画面が選ばれても始まらないように、先に止める
            screen.stop()
            #endif
            await mic.stop()
            #if canImport(ScreenCaptureKit) && !targetEnvironment(simulator)
            await screen.waitUntilStopped()
            #endif
            await activity.end()
            await previous?.value
        }
        closing = task
        Self.lastClosing = task
        await task.value
    }

    // MARK: ロック画面

    private var activityState: LiveActivityAttributes.ContentState {
        let status: LiveActivityAttributes.Status =
            switch connection {
            case .stopped: .stopped
            case .connecting: live.startedAt == nil || isSwitching ? .preparing : .reconnecting
            case .live: live.startedAt == nil ? .preparing : .live
            }
        return .init(
            title: live.title,
            status: status, isMuted: isMuted,
            // 電話などで使えない間も、声は届いていない
            hasMicrophone: hasMicrophone && !(source == .microphone && mic.isInterrupted),
            isSharingScreen: source == .screen,
            startedAt: live.startedAt, viewers: viewers?.current
        )
    }

    /// 状態が変わるたびに、ロック画面の表示を合わせる
    private func updateActivity() async {
        await LiveActivityController.removeLeftovers()
        guard !isClosed else { return }
        Self.current = self
        ToggleMuteIntent.action = { [weak self] in await self?.toggleMuteFromLockScreen() }
        let states = Observations { [weak self] in self?.activityState }
        for await state in states {
            guard !Task.isCancelled, let state else { return }
            await activity.show(state)
        }
    }

    private func toggleMuteFromLockScreen() async {
        guard connection != .stopped, hasMicrophone, !isEnded else { return }
        isMuted.toggle()
        // 戻る前に表示を変えておかないと、ボタンが古いまま見える
        await activity.show(activityState)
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
            // 切れている間に、別の場所で終了や変更をされていることがある
            Task {
                guard !isClosed else { return }
                try? await refresh()
            }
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
            revision += 1
            live = updated
            closeIfEnded()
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
            if let count = try? await service.viewers(live.id) {
                viewers = count
            } else {
                // 終わった配信では失敗する。終了の知らせを受け取れていないことがあるので確かめる
                try? await refresh()
            }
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
        await attempt {
            try await self.service.deleteComment(comment.id, from: self.live.id)
            // 切れている間は、削除の知らせが届かない
            self.handle(.deleted(comment.id))
        }
    }

    func hide(_ type: AutoModType, _ user: User) async {
        guard let value = type == .account ? user.account : user.domain else { return }
        await attempt { try await self.service.hide(type, value, tenantId: self.live.tenant.id) }
    }

    // MARK: 配信情報

    func setThumbnail(_ jpeg: Data) async {
        thumbnailRevision += 1
        let current = thumbnailRevision
        isUploadingThumbnail = true
        defer { if current == thumbnailRevision { isUploadingThumbnail = false } }
        await attempt {
            let image = try await self.service.uploadThumbnail(jpeg, tenantId: self.live.tenant.id)
            // 送っている間に選び直されていたら、新しいほうに任せる
            guard current == self.thumbnailRevision, !self.isClosed else { return }
            let previous = self.revision
            try await self.service.update(
                self.live.id,
                LivePatch(
                    config: .init(preferThumbnailType: "custom"), customThumbnailId: image.id
                ))
            guard previous == self.revision else {
                try? await self.refresh()
                return
            }
            self.revision += 1
            self.live.thumbnail = image
        }
    }

    func update(title: String, description: String, sensitive: Bool) async -> Bool {
        await attempt {
            let previous = self.revision
            try await self.service.update(
                self.live.id,
                LivePatch(
                    title: title, description: description, sensitive: sensitive
                ))
            // 保存を待つ間に届いた内容のほうが新しいかもしれない
            guard previous == self.revision else {
                try? await self.refresh()
                return
            }
            self.revision += 1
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
