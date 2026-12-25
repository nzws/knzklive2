import AudioToolbox
import AVFoundation
import UserNotifications

/// 配信が途切れたことを、画面を見ていなくても気づけるように知らせる。
///
/// すぐに戻る途切れでは知らせない。戻ったときは、知らせたあとだけ短く知らせる。
@MainActor
final class OutageAlert {
    private static let notificationID = "broadcast-outage"
    private static let delay = Duration.seconds(3)

    private var waiting: Task<Void, Never>?
    private var vibrating: Task<Void, Never>?
    private var hasAlerted = false

    static func requestPermission() async {
        _ = try? await UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound])
    }

    /// 送信できていた配信が切れた
    func disconnected() {
        guard waiting == nil, !hasAlerted else { return }
        waiting = Task {
            try? await Task.sleep(for: Self.delay)
            guard !Task.isCancelled else { return }
            waiting = nil
            hasAlerted = true
            // 録音中は通知の音と振動も止められるので、先に許可する
            vibrate(times: 3)
            notify("配信が途切れています", "自動でつなぎ直しています。", sound: .default)
        }
    }

    func recovered() {
        let wasAlerted = hasAlerted
        cancel()
        guard wasAlerted else { return }
        vibrate(times: 1)
        // 音を鳴らすと配信に入る
        notify("配信が戻りました", "つなぎ直しました。", sound: nil)
    }

    /// 配信をやめた。途切れの知らせも、戻った知らせも残さない
    func stopped() {
        cancel()
        if vibrating != nil {
            vibrating?.cancel()
            vibrating = nil
            try? AVAudioSession.sharedInstance().setAllowHapticsAndSystemSoundsDuringRecording(false)
        }
        UNUserNotificationCenter.current().removeDeliveredNotifications(withIdentifiers: [Self.notificationID])
    }

    private func cancel() {
        waiting?.cancel()
        waiting = nil
        hasAlerted = false
    }

    private func notify(_ title: String, _ body: String, sound: UNNotificationSound?) {
        let content = UNMutableNotificationContent()
        content.title = title
        content.body = body
        content.sound = sound
        content.interruptionLevel = .timeSensitive
        // 同じ ID なので、途切れの通知は「戻りました」に置き換わる
        UNUserNotificationCenter.current().add(
            UNNotificationRequest(identifier: Self.notificationID, content: content, trigger: nil)
        )
    }

    /// 許可したままにすると、ほかのアプリの通知の音や振動まで配信に入るので、知らせる間だけにする
    private func vibrate(times: Int) {
        vibrating?.cancel()
        vibrating = Task {
            guard !Task.isCancelled else { return }
            let session = AVAudioSession.sharedInstance()
            try? session.setAllowHapticsAndSystemSoundsDuringRecording(true)
            for _ in 0..<times {
                AudioServicesPlaySystemSound(kSystemSoundID_Vibrate)
                try? await Task.sleep(for: .milliseconds(800))
                guard !Task.isCancelled else { return }
            }
            try? await Task.sleep(for: .seconds(1))
            guard !Task.isCancelled else { return }
            try? session.setAllowHapticsAndSystemSoundsDuringRecording(false)
        }
    }
}
