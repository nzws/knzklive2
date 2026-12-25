import ActivityKit
import AppIntents

/// ロック画面と Dynamic Island に出す内容
struct LiveActivityAttributes: ActivityAttributes {
    struct ContentState: Codable, Hashable {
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

    let title: String
}

/// ロック画面のミュートボタン。LiveActivityIntent なので、押すとアプリの中で動く。
/// 切り替え後の値を受け取る形にすると、アプリの処理を待たずにボタンの見た目が変わる。
struct SetMuteIntent: SetValueIntent, LiveActivityIntent {
    static let title: LocalizedStringResource = "ミュート"
    static let isDiscoverable = false

    /// アプリが配信中だけ入れる
    @MainActor static var action: (@MainActor (Bool) async -> Void)?

    @Parameter(title: "ミュート")
    var value: Bool

    func perform() async throws -> some IntentResult {
        await Self.action?(value)
        return .result()
    }
}
