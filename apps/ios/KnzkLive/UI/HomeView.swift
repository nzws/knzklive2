import SwiftUI

struct HomeView: View {
    let service: any LiveService

    @Environment(AccountStore.self) private var store
    @State private var entries: [TenantEntry]?
    @State private var tenantId: Int?
    @State private var isCreating = false
    @State private var session: LiveSession?
    /// 作成画面が閉じきってから開く。閉じる途中で開くと表示されないことがある
    @State private var pending: LiveSession?
    @State private var errorMessage: String?

    private var entry: TenantEntry? {
        entries?.first { $0.tenant.id == tenantId } ?? entries?.first
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: 16) {
                    if let entries, entries.isEmpty {
                        ContentUnavailableView {
                            Label("配信ページがありません", systemImage: "person.crop.rectangle.badge.plus")
                        } description: {
                            Text("Web で配信ページを作ると、ここから配信できます。")
                        } actions: {
                            Link("Web を開く", destination: AppConfig.webURL)
                        }
                    } else {
                        if let live = entry?.recentLive, live.endedAt == nil { resumeCard(live) }
                        startCard
                    }
                }
                .padding(20)
            }
            .background(Theme.backdrop)
            .navigationTitle("KnzkLive")
            .toolbar { menu }
            .refreshable { await load() }
        }
        .task { await load() }
        .sheet(isPresented: $isCreating, onDismiss: openPending) { createSheet }
        .fullScreenCover(item: $session, onDismiss: { Task { await load() } }) { LiveView(session: $0) }
        .errorAlert($errorMessage)
    }

    private var startCard: some View {
        Button { isCreating = true } label: {
            VStack(alignment: .leading, spacing: 0) {
                Image(systemName: "mic.fill")
                    .font(.system(size: 34, weight: .semibold))
                    .foregroundStyle(Theme.backgroundDeep)
                    .frame(width: 76, height: 76)
                    .background(Theme.accent, in: .circle)
                Spacer(minLength: 56)
                Text("配信を始める").font(.title.bold()).foregroundStyle(.white)
                Text("声とコメントで気軽に。画面の共有は、始めたあとからでも切り替えられます")
                    .font(.subheadline)
                    .foregroundStyle(.white.opacity(0.75))
                    .padding(.top, 6)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(24)
            .background(
                LinearGradient(
                    colors: [Color(hex: 0x2C5282), Color(hex: 0x2A4365)], startPoint: .topLeading, endPoint: .bottomTrailing
                ),
                in: .rect(cornerRadius: 28)
            )
            .overlay(RoundedRectangle(cornerRadius: 28).strokeBorder(Theme.border))
            .contentShape(.rect(cornerRadius: 28))
        }
        .buttonStyle(PressableStyle())
        .disabled(entry == nil)
    }

    private func resumeCard(_ live: Live) -> some View {
        VStack(alignment: .leading, spacing: 14) {
            VStack(alignment: .leading, spacing: 4) {
                Text(live.startedAt == nil ? "まだ始めていない配信" : "終了していない配信")
                    .font(.footnote.bold())
                    .foregroundStyle(Theme.warning)
                Text(live.title).font(.headline).lineLimit(2)
            }
            Button("配信を再開") { open(LiveSession(live: live, service: service)) }
                .buttonStyle(.borderedProminent)
                .foregroundStyle(Theme.backgroundDeep)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(20)
        .card()
    }

    @ViewBuilder
    private var createSheet: some View {
        if let tenant = entry?.tenant {
            CreateLiveView(tenant: tenant, service: service) { live, announcement in
                pending = LiveSession(live: live, service: service, announcement: announcement)
                isCreating = false
            }
        }
    }

    private var menu: some View {
        Menu {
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
        } label: {
            Label("アカウント", systemImage: "person.crop.circle")
        }
    }

    private func openPending() {
        guard let pending else { return }
        self.pending = nil
        open(pending)
    }

    private func open(_ session: LiveSession) {
        self.session = session
        Task { await session.start() }
    }

    private func load() async {
        do {
            entries = try await service.tenants()
        } catch is CancellationError {
        } catch let error as URLError where error.code == .cancelled {
        } catch {
            errorMessage = error.localizedDescription
        }
    }
}
