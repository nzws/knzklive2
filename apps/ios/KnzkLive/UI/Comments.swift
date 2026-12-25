import SwiftUI

struct CommentList: View {
    let session: LiveSession

    @State private var isAtBottom = true
    @State private var position = ScrollPosition(edge: .bottom)
    @State private var hiding: (type: AutoModType, user: User)?

    var body: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 14) {
                ForEach(session.comments) { comment in
                    CommentRow(comment: comment, user: session.users[comment.userId])
                        .contextMenu { menu(comment) }
                }
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 12)
        }
        .defaultScrollAnchor(.bottom)
        .scrollPosition($position)
        .scrollDismissesKeyboard(.interactively)
        .onScrollGeometryChange(for: Bool.self) { geometry in
            geometry.contentOffset.y + geometry.containerSize.height >= geometry.contentSize.height - 60
        } action: { _, new in
            isAtBottom = new
        }
        // さかのぼって読んでいる間は動かさない
        .onChange(of: session.comments.last?.id) {
            if isAtBottom { withAnimation(Theme.spring) { position.scrollTo(edge: .bottom) } }
        }
        .mask {
            VStack(spacing: 0) {
                LinearGradient(colors: [.clear, .black], startPoint: .top, endPoint: .bottom).frame(height: 16)
                Color.black
            }
        }
        .overlay {
            if session.comments.isEmpty {
                Text("コメントはここに流れます").font(.subheadline).foregroundStyle(Theme.secondary)
            }
        }
        .overlay(alignment: .bottom) { notice }
        .animation(Theme.spring, value: isAtBottom)
        .alert(
            "この人のコメントを非表示にしますか？",
            isPresented: Binding(
                get: { hiding != nil }, set: { if !$0 { hiding = nil } }
            ), presenting: hiding
        ) { target in
            Button("非表示にする", role: .destructive) { Task { await session.hide(target.type, target.user) } }
            Button("キャンセル", role: .cancel) {}
        } message: { target in
            Text(target.type == .account ? target.user.account : "\(target.user.domain ?? "") のすべてのユーザー")
        }
    }

    @ViewBuilder
    private var notice: some View {
        if !isAtBottom {
            Button {
                withAnimation(Theme.spring) { position.scrollTo(edge: .bottom) }
            } label: {
                Label("最新へ", systemImage: "arrow.down")
                    .font(.subheadline.bold())
                    .foregroundStyle(Theme.backgroundDeep)
                    .padding(.horizontal, 16)
                    .padding(.vertical, 10)
                    .background(Theme.accent, in: .capsule)
            }
            .buttonStyle(PressableStyle())
            .padding(.bottom, 8)
            .transition(.opacity.combined(with: .offset(y: 12)))
        } else if !session.isReceivingComments {
            Label("コメントに接続しています", systemImage: "arrow.triangle.2.circlepath")
                .font(.footnote)
                .foregroundStyle(Theme.secondary)
                .padding(.bottom, 8)
        }
    }

    @ViewBuilder
    private func menu(_ comment: Comment) -> some View {
        Button("コピー", systemImage: "doc.on.doc") { UIPasteboard.general.string = comment.content }
        if let user = session.users[comment.userId] {
            if let url = URL(string: user.url), url.scheme == "https" {
                Link(destination: url) { Label("プロフィールを開く", systemImage: "person.crop.circle") }
            }
            Section(user.account) {
                Button("この人を非表示", systemImage: "eye.slash", role: .destructive) { hiding = (.account, user) }
                if let domain = user.domain {
                    Button("\(domain) を非表示", systemImage: "network.slash", role: .destructive) {
                        hiding = (.domain, user)
                    }
                }
            }
        }
        Button("コメントを削除", systemImage: "trash", role: .destructive) { Task { await session.delete(comment) } }
    }
}

private struct CommentRow: View {
    let comment: Comment
    let user: User?

    var body: some View {
        HStack(alignment: .top, spacing: 10) {
            AsyncImage(url: user?.avatarUrl.flatMap(URL.init(string:))) {
                $0.resizable().scaledToFill()
            } placeholder: {
                Theme.surface.overlay {
                    Text(user?.name.prefix(1) ?? "").font(.caption.bold()).foregroundStyle(Theme.secondary)
                }
            }
            .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
            .frame(width: 32, height: 32)
            .clipShape(.circle)
            .accessibilityHidden(true)

            VStack(alignment: .leading, spacing: 2) {
                // 名前は後から届く。届いたときに行の高さが変わらないようにする
                Text(user?.name ?? " ").font(.caption.bold()).foregroundStyle(Theme.secondary).lineLimit(1)
                Text(comment.content).font(.body).fixedSize(horizontal: false, vertical: true)
                if comment.isHidden {
                    Text("モデレーションにより非表示").font(.caption).foregroundStyle(Theme.live)
                }
            }
            .opacity(comment.isHidden ? 0.6 : 1)
            Spacer(minLength: 0)
        }
        .contentShape(.rect)
        .accessibilityElement(children: .combine)
    }
}

struct CommentField: View {
    let session: LiveSession
    var isTyping: FocusState<Bool>.Binding

    @AppStorage("commentsPublicly") private var isPublic = true
    @State private var text = ""
    @State private var isSending = false

    /// サーバーは Unicode のコードポイントで 100 文字まで受け付ける
    private var excess: Int { trimmed.unicodeScalars.count - 100 }
    private var trimmed: String { text.trimmingCharacters(in: .whitespacesAndNewlines) }

    var body: some View {
        HStack(spacing: 8) {
            if let hashtag = session.live.hashtag {
                Button {
                    isPublic.toggle()
                } label: {
                    Image(systemName: isPublic ? "globe" : "lock.fill")
                        .foregroundStyle(isPublic ? Theme.accent : Theme.secondary)
                        .frame(width: 44, height: 44)
                }
                .accessibilityLabel(isPublic ? "#\(hashtag) を付けて投稿する" : "コメントだけを送る")
            }
            TextField("コメント", text: $text, prompt: Text(prompt))
                .focused(isTyping)
                .submitLabel(.send)
                .onSubmit(send)
                .padding(.leading, session.live.hashtag == nil ? 16 : 0)
            if excess > 0 {
                Text("−\(excess)")
                    .font(.footnote.bold())
                    .monospacedDigit()
                    .foregroundStyle(Theme.live)
                    .accessibilityLabel("\(excess) 文字多すぎます")
            }
            Button(action: send) {
                Image(systemName: "arrow.up.circle.fill")
                    .font(.title)
                    .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
                    .frame(width: 44, height: 44)
            }
            .disabled(trimmed.isEmpty || excess > 0 || isSending)
            .accessibilityLabel("送信")
        }
        .frame(minHeight: 48)
        .background(Theme.surface, in: .capsule)
    }

    private var prompt: String {
        guard isPublic, let hashtag = session.live.hashtag else { return "コメントする" }
        return "#\(hashtag) で投稿"
    }

    private func send() {
        guard !trimmed.isEmpty, excess <= 0, !isSending else { return }
        isSending = true
        let sent = trimmed
        // 待っている間に次のコメントを書けるように先に消し、送れなかったら戻す
        text = ""
        Task {
            if await !session.send(sent, publicly: isPublic) { text = text.isEmpty ? sent : "\(sent) \(text)" }
            isSending = false
        }
    }
}
