import SwiftUI

struct LiveMenu: View {
    let session: LiveSession
    /// 配信を終わらせずに、準備の画面へ戻る
    let onClose: () -> Void

    @Environment(\.dismiss) private var dismiss
    @State private var confirmsEnd = false
    @State private var isEnding = false

    var body: some View {
        NavigationStack {
            List {
                Section {
                    VStack(alignment: .leading, spacing: 6) {
                        Text(session.live.title).font(.headline).lineLimit(2)
                        if let viewers = session.viewers {
                            Text("視聴中 \(viewers.current.formatted()) 人・のべ \(viewers.sum.formatted()) 人")
                                .font(.subheadline)
                                .foregroundStyle(Theme.secondary)
                        }
                    }
                }
                Section {
                    if let url = URL(string: session.live.publicUrl) {
                        ShareLink(item: url) {
                            Label {
                                Text("リンクを共有").foregroundStyle(.white)
                            } icon: {
                                Image(systemName: "square.and.arrow.up")
                            }
                        }
                    }
                    NavigationLink {
                        EditLiveView(session: session)
                    } label: {
                        Label("配信情報を編集", systemImage: "pencil")
                    }
                    .disabled(isEnding)
                    NavigationLink {
                        LogView(log: session.log)
                    } label: {
                        Label("接続の記録", systemImage: "list.bullet.rectangle")
                    }
                }
                // この端末から送っていないときだけ。声が流れたまま画面を離れられないようにする
                if session.connection == .stopped {
                    Section {
                        Button {
                            dismiss()
                            onClose()
                        } label: {
                            Label("準備の画面に戻る", systemImage: "chevron.backward").foregroundStyle(.white)
                        }
                    }
                }
                Section {
                    Button(role: .destructive) {
                        confirmsEnd = true
                    } label: {
                        if isEnding {
                            ProgressView()
                        } else {
                            Label("配信を終了", systemImage: "stop.circle.fill").foregroundStyle(Theme.live)
                        }
                    }
                    .disabled(isEnding)
                    .confirmationDialog("配信を終了しますか？", isPresented: $confirmsEnd, titleVisibility: .visible) {
                        Button("配信を終了", role: .destructive, action: end)
                    } message: {
                        Text("終了した配信は再開できません。")
                    }
                }
            }
            .scrollContentBackground(.hidden)
            .background(Theme.backdrop)
            .navigationTitle("配信メニュー")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { Button("閉じる") { dismiss() } }
        }
        .presentationDetents([.medium, .large])
    }

    private func end() {
        isEnding = true
        Task {
            await session.end()
            isEnding = false
            // 失敗したときは、理由を見てやり直せるように残す
            if session.isEnded { dismiss() }
        }
    }
}

private struct EditLiveView: View {
    let session: LiveSession

    @Environment(\.dismiss) private var dismiss
    @State private var title: String
    @State private var description: String
    @State private var sensitive: Bool
    @State private var isSaving = false

    init(session: LiveSession) {
        self.session = session
        _title = State(initialValue: session.live.title)
        _description = State(initialValue: session.live.description ?? "")
        _sensitive = State(initialValue: session.live.sensitive)
    }

    private var canSave: Bool {
        !title.trimmingCharacters(in: .whitespaces).isEmpty
            && InputRule.title.problem(in: title) == nil && InputRule.description.problem(in: description) == nil
    }

    var body: some View {
        Form {
            TextField("タイトル", text: $title)
            ProblemLabel(message: InputRule.title.problem(in: title))
            TextField("説明文", text: $description, axis: .vertical).lineLimit(3...8)
            ProblemLabel(message: InputRule.description.problem(in: description))
            Toggle("センシティブな内容を含む", isOn: $sensitive)
        }
        .disabled(isSaving)
        .interactiveDismissDisabled(isSaving)
        .navigationBarBackButtonHidden(isSaving)
        .scrollContentBackground(.hidden)
        .background(Theme.backdrop)
        .navigationTitle("配信情報を編集")
        .toolbar {
            Button("保存") {
                isSaving = true
                Task {
                    let isSaved = await session.update(
                        title: title, description: description, sensitive: sensitive
                    )
                    isSaving = false
                    if isSaved { dismiss() }
                }
            }
            .disabled(!canSave || isSaving)
        }
    }
}

private struct LogView: View {
    @ObservedObject var log: BroadcastLog

    var body: some View {
        List(log.entries.reversed()) { entry in
            Text(entry.text).font(.caption.monospaced()).textSelection(.enabled)
        }
        .scrollContentBackground(.hidden)
        .background(Theme.backdrop)
        .navigationTitle("接続の記録")
        .toolbar { ShareLink(item: log.fileURL) }
    }
}
