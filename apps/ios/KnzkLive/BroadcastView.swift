import SwiftUI

struct BroadcastView: View {
    #if canImport(ScreenCaptureKit) && !targetEnvironment(simulator)
    var body: some View { BroadcastForm() }
    #else
    var body: some View {
        ContentUnavailableView(
            "シミュレータでは使えません",
            systemImage: "iphone.slash",
            description: Text("画面の取り込みは iOS 27 以降の実機で試してください。")
        )
    }
    #endif
}

#if canImport(ScreenCaptureKit) && !targetEnvironment(simulator)
private struct BroadcastForm: View {
    @StateObject private var broadcaster = ScreenBroadcaster()
    @AppStorage("serverURL") private var serverURL = "rtmp://"
    @AppStorage("orientation") private var orientation = OutputOrientation.landscape
    @AppStorage("videoBitRate") private var videoBitRate = 2_000_000
    /// 配信ごとに変わる値なので保存しない
    @State private var streamKey = ""

    var body: some View {
        NavigationStack {
            Form {
                Section("配信") {
                    LabeledContent("状態", value: stateLabel)
                    if broadcaster.state == .live || broadcaster.state == .connecting {
                        LabeledContent("マイク", value: broadcaster.isMicrophoneEnabled ? "オン" : "オフ")
                    }
                    if broadcaster.state == .idle {
                        Button("画面を選んで配信を始める", action: start)
                    } else {
                        Button("配信を止める", role: .destructive, action: broadcaster.stop)
                            .disabled(broadcaster.state == .stopping)
                    }
                    if let message = broadcaster.errorMessage {
                        Text(message).foregroundStyle(.red)
                    }
                }
                Section("送信先") {
                    TextField("サーバー", text: $serverURL, prompt: Text("rtmps://example.com:1936/live"))
                        .keyboardType(.URL)
                    SecureField("ストリームキー", text: $streamKey)
                }
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .disabled(broadcaster.state != .idle)
                Section("映像") {
                    Picker("向き", selection: $orientation) {
                        ForEach(OutputOrientation.allCases) { Text($0.label).tag($0) }
                    }
                    Picker("ビットレート", selection: $videoBitRate) {
                        ForEach([1_000_000, 2_000_000, 3_000_000, 4_000_000], id: \.self) {
                            Text("\($0 / 1_000_000) Mbps").tag($0)
                        }
                    }
                }
                .disabled(broadcaster.state != .idle)
                LogSection(log: broadcaster.log)
            }
            .navigationTitle("KnzkLive")
        }
    }

    private var stateLabel: String {
        switch broadcaster.state {
        case .idle: "停止中"
        case .picking: "画面を選択中"
        case .starting: "準備中"
        case .connecting: "接続中"
        case .live: "配信中"
        case .stopping: "停止処理中"
        }
    }

    private func start() {
        broadcaster.start(BroadcastSettings(
            serverURL: serverURL,
            streamKey: streamKey,
            orientation: orientation,
            videoBitRate: videoBitRate
        ))
    }
}

private struct LogSection: View {
    @ObservedObject var log: BroadcastLog

    var body: some View {
        Section("記録") {
            if !log.entries.isEmpty {
                ShareLink("記録を共有", item: log.fileURL)
            }
            ForEach(log.entries.reversed()) { entry in
                Text(entry.text)
                    .font(.caption.monospaced())
                    .textSelection(.enabled)
            }
        }
    }
}
#endif
