import SwiftUI

/// ログイン後の画面。終わっていない配信があればその画面、なければ配信の作成を開く。
struct HomeView: View {
    let service: any LiveService

    @Environment(AccountStore.self) private var store
    @Environment(\.scenePhase) private var scenePhase
    @State private var entries: [TenantEntry]?
    @State private var tenantId: Int?
    @State private var session: LiveSession?
    /// 終わらせずに画面だけ閉じた配信。自動では開き直さない
    @State private var closedLiveIds: Set<Int> = []
    @State private var isCreating = false
    /// 重なって読み込んだときに、古い結果を使わない
    @State private var loadRevision = 0
    @State private var errorMessage: String?
    @State private var me: User?
    @State private var avatar: UIImage?

    private var entry: TenantEntry? {
        entries?.first { $0.tenant.id == tenantId } ?? entries?.first
    }

    var body: some View {
        ZStack {
            if let session {
                LiveView(session: session, onClose: close)
                    .id(session.id)
                    .transition(.opacity)
            } else {
                NavigationStack {
                    content
                        .safeAreaInset(edge: .top) { reloadBanner }
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                        .background(Theme.backdrop)
                        .toolbar { menu }
                }
                .transition(.opacity)
            }
        }
        .animation(Theme.spring, value: session?.id)
        .task { await load() }
        .task { await loadMe() }
        .onChange(of: tenantId) { openUnfinished() }
        .onChange(of: scenePhase) { _, phase in
            // Web など別の場所で配信を始めていたら、その配信を開く
            if phase == .active, session == nil, entries != nil { Task { await load() } }
        }
    }

    @ViewBuilder
    private var content: some View {
        if let live = entry?.recentLive, live.endedAt == nil {
            ContentUnavailableView {
                Label("終わっていない配信があります", systemImage: "dot.radiowaves.left.and.right")
            } description: {
                Text(live.title)
            } actions: {
                Button("配信の画面を開く") { open(LiveSession(live: live, service: service)) }
            }
        } else if let entry {
            CreateLiveView(
                tenant: entry.tenant, previous: entry.recentLive, service: service, isCreating: $isCreating
            ) { live, announcement in
                // 作っている間にログインが切れていたら、始めない
                guard store.service === service, self.session == nil else { return }
                let session = LiveSession(live: live, service: service, announcement: announcement)
                open(session)
                Task { await session.start() }
            } onFail: {
                // 返事だけが届かず、配信はできていることがある
                Task { await load() }
            }
            // 配信ページを切り替えたら、そのページの前回の設定で作り直す
            .id(entry.tenant.id)
        } else if entries != nil {
            ContentUnavailableView {
                Label("配信ページがありません", systemImage: "person.crop.rectangle.badge.plus")
            } description: {
                Text("Web で配信ページを作ると、ここから配信できます。")
            } actions: {
                Link("Web を開く", destination: AppConfig.webURL)
                Button("読み込み直す") { Task { await load() } }
            }
        } else if let errorMessage {
            ContentUnavailableView {
                Label("読み込めませんでした", systemImage: "wifi.exclamationmark")
            } description: {
                Text(errorMessage)
            } actions: {
                Button("もう一度試す") { Task { await load() } }
            }
        } else {
            ProgressView()
        }
    }

    /// すでに表示しているものがあるときの、読み込み直しの失敗
    @ViewBuilder
    private var reloadBanner: some View {
        if entries != nil, let errorMessage {
            HStack {
                Text(errorMessage).font(.footnote).frame(maxWidth: .infinity, alignment: .leading)
                Button("もう一度試す") { Task { await load() } }.font(.footnote.bold())
            }
            .padding(12)
            .background(Theme.surface, in: .rect(cornerRadius: 12))
            .padding(.horizontal, 20)
        }
    }

    private var menu: some View {
        Menu {
            if let me {
                Section {
                    if let url = URL(string: me.url) {
                        Link(destination: url) {
                            Text(me.name)
                            // 表示名がない人は、名前の代わりにアカウントが出ている
                            if me.name != me.account { Text(me.account) }
                        }
                    }
                }
            }
            if let entries, entries.count > 1 {
                Picker("配信ページ", selection: Binding(get: { entry?.tenant.id }, set: { tenantId = $0 })) {
                    ForEach(entries, id: \.tenant.id) { Text($0.tenant.name).tag(Optional($0.tenant.id)) }
                }
            }
            if let account = store.account {
                Section(account.domain) {
                    Button("ログアウト", systemImage: "rectangle.portrait.and.arrow.right", role: .destructive) {
                        store.signOut()
                    }
                }
            }
            #if DEBUG
            if store.account == nil { Button("開発用を終わる") { store.endDemo() } }
            #endif
            Section {
                // ただのバージョン表示に見せておく
                Button(AppConfig.version) { Task { try? await switchHiddenIcon() } }
            }
        } label: {
            if let avatar {
                Image(uiImage: avatar)
                    .resizable()
                    .scaledToFill()
                    .frame(width: 32, height: 32)
                    .clipShape(.circle)
                    .accessibilityLabel("アカウント")
            } else {
                Label("アカウント", systemImage: "person.crop.circle")
            }
        }
        .disabled(isCreating)
    }

    /// 取れなくても配信はできるので、失敗したら人型のアイコンのままにする
    private func loadMe() async {
        guard me == nil, let me = try? await service.me() else { return }
        self.me = me
        guard let url = me.avatarUrl.flatMap(URL.init(string:)),
            let (data, _) = try? await URLSession.shared.data(from: url),
            let image = UIImage(data: data)
        else { return }
        avatar = await image.byPreparingThumbnail(ofSize: Self.avatarSize(for: image)) ?? image
    }

    /// 短い辺を 96px にする。縦横比は変えない
    private static func avatarSize(for image: UIImage) -> CGSize {
        let scale = 96 / max(min(image.size.width, image.size.height), 1)
        return CGSize(width: image.size.width * scale, height: image.size.height * scale)
    }

    private func open(_ new: LiveSession) {
        if let session { Task { await session.close() } }
        session = new
        store.session = new
    }

    /// 開くだけで、送信は始めない。アプリを開いただけで声が流れるのを防ぐ
    private func openUnfinished() {
        guard session == nil, let live = entry?.recentLive, opensAutomatically(live) else { return }
        open(LiveSession(live: live, service: service))
    }

    private func opensAutomatically(_ live: Live) -> Bool { live.endedAt == nil && !closedLiveIds.contains(live.id) }

    private func hasUnfinished(_ entry: TenantEntry?) -> Bool {
        guard let live = entry?.recentLive else { return false }
        return opensAutomatically(live)
    }

    private func close() {
        if let session, !session.isEnded {
            closedLiveIds.insert(session.live.id)
            Task { await session.close() }
        }
        session = nil
        entries = nil
        Task { await load() }
    }

    private func load() async {
        errorMessage = nil
        loadRevision += 1
        let current = loadRevision
        do {
            let selected = tenantId
            let entries = try await service.tenants()
            // 作っている途中なら、終わったときに開く
            guard !isCreating, current == loadRevision else { return }
            self.entries = entries
            // 選んでいる配信ページになければ、ほかの配信ページの終わっていない配信を開く
            if tenantId == selected, !hasUnfinished(entry), let unfinished = entries.first(where: { hasUnfinished($0) })
            {
                tenantId = unfinished.tenant.id
            }
            openUnfinished()
        } catch is CancellationError {
        } catch let error as URLError where error.code == .cancelled {
        } catch {
            if current == loadRevision { errorMessage = error.localizedDescription }
        }
    }
}
