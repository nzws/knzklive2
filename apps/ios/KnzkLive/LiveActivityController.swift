import ActivityKit
import Foundation

/// 配信の状態をロック画面と Dynamic Island に出す。
///
/// 出せるのはアプリを表に出している間だけなので、配信がつながった時点で出し、終わるまで残す。
@MainActor
final class LiveActivityController {
    private var activity: Activity<LiveActivityAttributes>?
    private var last: LiveActivityAttributes.ContentState?
    /// 更新が前後しないように、前の更新を待ってから送る
    private var pending: Task<Void, Never>?

    /// 前回の起動で残ったものを消す。アプリが落ちると、配信が止まっても表示だけ残る
    static func removeLeftovers() async {
        for activity in Activity<LiveActivityAttributes>.activities {
            await activity.end(nil, dismissalPolicy: .immediate)
        }
    }

    /// - Parameter force: 前と同じ内容でも送る
    func show(_ state: LiveActivityAttributes.ContentState, title: String, force: Bool = false) async {
        guard activity == nil else { return await update(state, force: force) }
        // 設定で切られていることもある。出せなくても配信は続ける
        guard state.status == .live, ActivityAuthorizationInfo().areActivitiesEnabled else { return }
        activity = try? Activity.request(
            attributes: LiveActivityAttributes(title: title), content: .init(state: state, staleDate: nil)
        )
        if activity != nil { last = state }
    }

    private func update(_ state: LiveActivityAttributes.ContentState, force: Bool) async {
        guard let activity, force || state != last else { return }
        last = state
        let previous = pending
        let task = Task {
            await previous?.value
            await activity.update(.init(state: state, staleDate: nil))
        }
        pending = task
        await task.value
    }

    func end() async {
        guard let activity else { return }
        self.activity = nil
        last = nil
        await pending?.value
        pending = nil
        await activity.end(nil, dismissalPolicy: .immediate)
    }
}
