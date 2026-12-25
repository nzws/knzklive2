import SwiftUI

struct CreateLiveView: View {
    let tenant: Tenant
    let source: BroadcastSource
    let service: any LiveService
    let onCreate: (Live, _ announcement: String?) -> Void

    @Environment(\.dismiss) private var dismiss
    // よく使う設定は次の配信にも引き継ぐ
    @AppStorage("lastTitle") private var title = ""
    @AppStorage("lastHashtag") private var hashtag = ""
    @AppStorage("lastPrivacy") private var privacy = LivePrivacy.everyone
    @AppStorage("announces") private var announces = true
    @AppStorage("announcement") private var announcement = Self.defaultAnnouncement
    @State private var description = ""
    @State private var sensitive = false
    @State private var requiresFollowing = false
    @State private var requiresFollower = false
    @State private var showsDetails = false
    @State private var thumbnail: UIImage?
    @State private var isCreating = false
    @State private var errorMessage: String?

    private static let defaultAnnouncement = "KnzkLive で配信中！ {url} {hashtag}"
    private static let maximumTitleLength = 100

    private var trimmedTitle: String { title.trimmingCharacters(in: .whitespacesAndNewlines) }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 24) {
                    ThumbnailButton(image: thumbnail, url: nil) { thumbnail = $0 }

                    TextField("タイトル", text: $title, prompt: Text("今日の雑談"), axis: .vertical)
                        .font(.title2.bold())
                        .lineLimit(1...3)
                        .onChange(of: title) { title = String(title.prefix(Self.maximumTitleLength)) }

                    VStack(spacing: 0) {
                        row {
                            Picker("公開範囲", selection: $privacy) {
                                Text("だれでも").tag(LivePrivacy.everyone)
                                Text("ログインした人").tag(LivePrivacy.signedIn)
                            }
                        }
                        if privacy == .signedIn {
                            Divider()
                            row { Toggle("自分のフォロワーだけ", isOn: $requiresFollowing) }
                            Divider()
                            row { Toggle("自分がフォローしている人だけ", isOn: $requiresFollower) }
                        }
                        Divider()
                        row { Toggle("始めたら公開で投稿する", isOn: $announces) }
                        if announces {
                            TextField("投稿文", text: $announcement, axis: .vertical)
                                .font(.subheadline)
                                .padding([.horizontal, .bottom], 16)
                        }
                    }
                    .card()

                    DisclosureGroup("くわしい設定", isExpanded: $showsDetails) {
                        VStack(alignment: .leading, spacing: 0) {
                            row { TextField("説明文", text: $description, axis: .vertical).lineLimit(2...6) }
                            Divider()
                            row {
                                TextField("コメント用ハッシュタグ", text: $hashtag)
                                    .textInputAutocapitalization(.never)
                                    .autocorrectionDisabled()
                            }
                            Divider()
                            row { Toggle("センシティブな内容を含む", isOn: $sensitive) }
                        }
                        .card()
                        .padding(.top, 12)
                    }
                    .foregroundStyle(.white)
                }
                .padding(20)
                .animation(Theme.spring, value: privacy)
                .animation(Theme.spring, value: announces)
            }
            .scrollDismissesKeyboard(.interactively)
            .safeAreaInset(edge: .bottom) {
                Button(action: create) {
                    if isCreating {
                        ProgressView().tint(Theme.backgroundDeep)
                    } else {
                        Text(source == .microphone ? "配信を始める" : "画面を選んで始める")
                    }
                }
                .buttonStyle(PrimaryStyle())
                .disabled(trimmedTitle.isEmpty || isCreating)
                .padding(20)
                .background(.ultraThinMaterial)
            }
            .background(Theme.backdrop)
            .navigationTitle(source == .microphone ? "マイクで配信" : "画面を配信")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("キャンセル") { dismiss() } }
            }
        }
        .interactiveDismissDisabled(isCreating)
        .errorAlert($errorMessage)
    }

    private func row(@ViewBuilder _ content: () -> some View) -> some View {
        content()
            .frame(maxWidth: .infinity, minHeight: 52, alignment: .leading)
            .padding(.horizontal, 16)
    }

    private func create() {
        isCreating = true
        Task {
            defer { isCreating = false }
            do {
                var imageId: Int?
                if let thumbnail, let jpeg = thumbnail.thumbnailJPEG() {
                    imageId = try await service.uploadThumbnail(jpeg, tenantId: tenant.id).id
                }
                let isPrivate = privacy == .signedIn
                let tag = hashtag.trimmingCharacters(in: CharacterSet(charactersIn: "#＃ 　"))
                let live = try await service.create(NewLive(
                    tenantId: tenant.id, title: trimmedTitle, description: description, privacy: privacy,
                    sensitive: sensitive, hashtag: tag,
                    config: .init(
                        preferThumbnailType: imageId == nil ? "generate" : "custom",
                        isRequiredFollowing: isPrivate && requiresFollowing,
                        isRequiredFollower: isPrivate && requiresFollower
                    ),
                    customThumbnailId: imageId
                ))
                onCreate(live, announces ? announcement : nil)
            } catch {
                errorMessage = error.localizedDescription
            }
        }
    }
}
