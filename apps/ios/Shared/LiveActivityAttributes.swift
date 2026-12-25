import ActivityKit
import AppIntents

/// ロック画面と Dynamic Island に出す内容
struct LiveActivityAttributes: ActivityAttributes {
    struct ContentState: Codable, Hashable {
        /// 配信中に変えられる
        var title: String
        var status: Status
        var isMuted: Bool
        /// 画面の選択でマイクをオフにしていると false になる
        var hasMicrophone: Bool
        var isSharingScreen: Bool
        var startedAt: Date?
        var viewers: Int?
    }

    enum Status: Codable, Hashable {
        case preparing
        case live
        case reconnecting
        case stopped
    }
}

/// ロック画面のミュートボタン。LiveActivityIntent なので、押すとアプリの中で動く
struct ToggleMuteIntent: LiveActivityIntent {
    static let title: LocalizedStringResource = "ミュートを切り替える"
    static let isDiscoverable = false

    /// アプリが配信中だけ入れる
    @MainActor static var action: (@MainActor () async -> Void)?

    func perform() async throws -> some IntentResult {
        await Self.action?()
        return .result()
    }
}
