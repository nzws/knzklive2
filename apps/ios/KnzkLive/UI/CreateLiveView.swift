import SwiftUI

struct CreateLiveView: View {
    let tenant: Tenant
    let service: any LiveService
    /// 作っている間は、親の画面でも配信ページの切り替えを止める
    @Binding var isCreating: Bool
    let onCreate: (Live, _ announcement: String?) -> Void
    let onFail: () -> Void

    @AppStorage("announces") private var announces = true
    @AppStorage("announcement") private var announcement = Self.defaultAnnouncement
    @State private var title: String
    @State private var description: String
    @State private var hashtag: String
    @State private var privacy: LivePrivacy
    @State private var sensitive: Bool
    @State private var requiresFollowing: Bool
    @State private var requiresFollower: Bool
    @State private var showsDetails: Bool
    /// 前回の配信から引き継いだ画像
    @State private var previousThumbnail: RemoteImage?
    @State private var thumbnail: UIImage?
    @State private var isReadingThumbnail = false
    @State private var isTitleMissing = false
    /// 直してほしいところがあるまま押された回数
    @State private var problemCount = 0
    @FocusState private var isTitleFocused: Bool
    @State private var errorMessage: String?

    private static let defaultAnnouncement = "KnzkLive で配信中！ {url} {hashtag}"
    private static let formID = "form"

    /// - Parameter previous: 前回の配信。Web と同じように、設定を次の配信に引き継ぐ
    init(
        tenant: Tenant, previous: Live?, service: any LiveService, isCreating: Binding<Bool>,
        onCreate: @escaping (Live, _ announcement: String?) -> Void, onFail: @escaping () -> Void
    ) {
        self.tenant = tenant
        self.service = service
        _isCreating = isCreating
        self.onCreate = onCreate
        self.onFail = onFail
        let description = previous?.description ?? ""
        let sensitive = previous?.sensitive ?? false
        _title = State(initialValue: previous?.title ?? "")
        _description = State(initialValue: description)
        _hashtag = State(initialValue: previous?.hashtag ?? "")
        _privacy = State(initialValue: previous.map { $0.privacy == .everyone ? .everyone : .signedIn } ?? .everyone)
        _sensitive = State(initialValue: sensitive)
        _requiresFollowing = State(initialValue: previous?.config?.isRequiredFollowing ?? false)
        _requiresFollower = State(initialValue: previous?.config?.isRequiredFollower ?? false)
        _previousThumbnail = State(initialValue: previous?.customThumbnail)
        // 引き継いだ内容に気づけるように、入っているときは開いておく
        _showsDetails = State(initialValue: !description.isEmpty || sensitive || previous?.hashtag?.isEmpty == false)
    }

    private var tag: String { hashtag.trimmingCharacters(in: CharacterSet(charactersIn: "#＃ 　")) }
    private var titleProblem: String? {
        trimmedTitle.isEmpty
            ? (isTitleMissing ? "タイトルを入力してください" : nil) : InputRule.title.problem(in: trimmedTitle)
    }
    private var trimmedTitle: String { title.trimmingCharacters(in: .whitespacesAndNewlines) }

    var body: some View {
        ScrollViewReader { scroll in
            ScrollView {
                VStack(alignment: .leading, spacing: 24) {
                    titleField

                    section("サムネイル画像") {
                        ThumbnailButton(
                            image: thumbnail, url: previousThumbnail?.url, isReading: $isReadingThumbnail
                        ) {
                            thumbnail = $0
                        } onRemove: {
                            thumbnail = nil
                            previousThumbnail = nil
                        }
                    }

                    VStack(spacing: 0) {
                        row {
                            // 横に収まらない文字の大きさでは、縦に並べる
                            ViewThatFits(in: .horizontal) {
                                HStack {
                                    Text("公開範囲").fixedSize()
                                    Spacer()
                                    privacyPicker.fixedSize()
                                }
                                VStack(alignment: .leading) {
                                    Text("公開範囲")
                                    privacyPicker
                                }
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
                            problem(InputRule.description.problem(in: description))
                            Divider()
                            row {
                                TextField("コメント用ハッシュタグ", text: $hashtag)
                                    .textInputAutocapitalization(.never)
                                    .autocorrectionDisabled()
                            }
                            problem(InputRule.hashtag.problem(in: tag))
                            Divider()
                            row { Toggle("センシティブな内容を含む", isOn: $sensitive) }
                        }
                        .card()
                        .padding(.top, 12)
                    }
                    .foregroundStyle(.white)
                }
                .padding(20)
                // 送る内容と、見えている内容を揃える
                .disabled(isCreating)
                .id(Self.formID)
                .animation(Theme.spring, value: privacy)
                .animation(Theme.spring, value: announces)
            }
            .scrollDismissesKeyboard(.interactively)
            .safeAreaInset(edge: .bottom) {
                // タイトルが空でも押せるようにして、何が足りないかを伝える
                Button {
                    let details = InputRule.description.problem(in: description) ?? InputRule.hashtag.problem(in: tag)
                    if details != nil { withAnimation(Theme.spring) { showsDetails = true } }
                    guard trimmedTitle.isEmpty || titleProblem != nil else {
                        if details == nil { create() } else { problemCount += 1 }
                        return
                    }
                    withAnimation(Theme.spring) {
                        isTitleMissing = true
                        scroll.scrollTo(Self.formID, anchor: .top)
                    }
                    isTitleFocused = true
                } label: {
                    if isCreating { ProgressView().tint(Theme.backgroundDeep) } else { Text("配信を始める") }
                }
                .buttonStyle(PrimaryStyle())
                .disabled(isCreating || isReadingThumbnail)
                .padding(20)
                .background(Theme.backgroundDeep)
            }
        }
        .background(Theme.backdrop)
        .navigationTitle("配信の準備")
        .navigationBarTitleDisplayMode(.inline)
        .errorAlert($errorMessage)
        .sensoryFeedback(.error, trigger: isTitleMissing) { _, isMissing in isMissing }
        .sensoryFeedback(.error, trigger: problemCount)
    }

    private var privacyPicker: some View {
        Picker("公開範囲", selection: $privacy) {
            Text("だれでも").tag(LivePrivacy.everyone)
            Text("ログインした人").tag(LivePrivacy.signedIn)
        }
        .labelsHidden()
    }

    private var titleField: some View {
        section("タイトル") {
            TextField("タイトル", text: $title, prompt: Text("例: 今日の雑談"), axis: .vertical)
                .font(.title3.bold())
                .lineLimit(1...3)
                .focused($isTitleFocused)
                .padding(16)
                .background(Theme.surface, in: .rect(cornerRadius: 14))
                .overlay(
                    RoundedRectangle(cornerRadius: 14)
                        .strokeBorder(titleBorder, lineWidth: titleProblem != nil || isTitleFocused ? 2 : 1)
                )
                .contentShape(.rect)
                .onTapGesture { isTitleFocused = true }
                .onChange(of: title) {
                    if !trimmedTitle.isEmpty { isTitleMissing = false }
                }
            ProblemLabel(message: titleProblem)
        }
    }

    private var titleBorder: Color {
        if titleProblem != nil { return Theme.live }
        return isTitleFocused ? Theme.accent : .white.opacity(0.2)
    }

    private func section(_ name: String, @ViewBuilder _ content: () -> some View) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(name).font(.subheadline.bold()).foregroundStyle(Theme.secondary)
            content()
        }
    }

    private func row(@ViewBuilder _ content: () -> some View) -> some View {
        content()
            .frame(maxWidth: .infinity, minHeight: 52, alignment: .leading)
            .padding(.horizontal, 16)
    }

    @ViewBuilder
    private func problem(_ message: String?) -> some View {
        if message != nil { ProblemLabel(message: message).padding([.horizontal, .bottom], 16) }
    }

    private func create() {
        isCreating = true
        Task { await PushServer.wakeLastUsed() }
        Task {
            defer { isCreating = false }
            do {
                var imageId = previousThumbnail?.id
                if let thumbnail, let jpeg = thumbnail.thumbnailJPEG() {
                    imageId = try await service.uploadThumbnail(jpeg, tenantId: tenant.id).id
                }
                let isPrivate = privacy == .signedIn
                let live = try await service.create(
                    NewLive(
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
                onFail()
            }
        }
    }
}

/// 入力欄の下に、直してほしいことを出す
struct ProblemLabel: View {
    let message: String?

    var body: some View {
        if let message {
            Label(message, systemImage: "exclamationmark.circle.fill")
                .font(.footnote.bold())
                .foregroundStyle(Theme.live)
                .transition(.opacity)
        }
    }
}
