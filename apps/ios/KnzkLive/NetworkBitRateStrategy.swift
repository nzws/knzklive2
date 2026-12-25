import HaishinKit

/// 送信が詰まったら映像のビットレートを下げ、落ち着いたら少しずつ戻す。
/// まったく送れない状態が続いたら知らせる。切断として届くのを待つと 30 秒ほどかかることがある。
actor NetworkBitRateStrategy: StreamBitRateStrategy {
    let mamimumVideoBitRate: Int
    let mamimumAudioBitRate = 0

    private let onBitRate: @Sendable (Int) -> Void
    private let minimumVideoBitRate = 300_000
    private var current: Int
    private var stableCount = 0

    /// 確認は 1 秒ごとに来る
    private static let stalledLimit = 4
    private let onStalled: @Sendable () -> Void
    private var stalledCount = 0

    /// 音声だけのときは onStalled だけを渡す
    init(
        maximumVideoBitRate: Int = 0,
        onBitRate: @escaping @Sendable (Int) -> Void = { _ in },
        onStalled: @escaping @Sendable () -> Void
    ) {
        self.onBitRate = onBitRate
        self.onStalled = onStalled
        mamimumVideoBitRate = maximumVideoBitRate
        current = maximumVideoBitRate
        onBitRate(maximumVideoBitRate)
    }

    func adjustBitrate(_ event: NetworkMonitorEvent, stream: some StreamConvertible) async {
        switch event {
        case .status(let report):
            checkStall(report)
            stableCount += 1
            guard current < mamimumVideoBitRate, stableCount >= 10 else { return }
            stableCount = 0
            current = min(current + mamimumVideoBitRate / 10, mamimumVideoBitRate)
        case .publishInsufficientBWOccured(let report):
            checkStall(report)
            stableCount = 0
            current = max(current * 7 / 10, minimumVideoBitRate)
        case .reset:
            stableCount = 0
            current = mamimumVideoBitRate
        }
        onBitRate(current)
    }

    private func checkStall(_ report: NetworkMonitorReport) {
        guard report.currentBytesOutPerSecond == 0, report.currentQueueBytesOut > 0 else {
            stalledCount = 0
            return
        }
        stalledCount += 1
        if stalledCount == Self.stalledLimit { onStalled() }
    }
}
