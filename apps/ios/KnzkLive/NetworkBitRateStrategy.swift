#if canImport(ScreenCaptureKit) && !targetEnvironment(simulator)
import HaishinKit

/// 送信が詰まったら映像のビットレートを下げ、落ち着いたら少しずつ戻す。
actor NetworkBitRateStrategy: StreamBitRateStrategy {
    let mamimumVideoBitRate: Int
    let mamimumAudioBitRate = 0

    private let encoder: VideoEncoder
    private let minimumVideoBitRate = 300_000
    private var current: Int
    private var stableCount = 0

    init(encoder: VideoEncoder, maximumVideoBitRate: Int) {
        self.encoder = encoder
        mamimumVideoBitRate = maximumVideoBitRate
        current = maximumVideoBitRate
        encoder.setBitRate(maximumVideoBitRate)
    }

    func adjustBitrate(_ event: NetworkMonitorEvent, stream: some StreamConvertible) async {
        switch event {
        case .status:
            stableCount += 1
            guard current < mamimumVideoBitRate, stableCount >= 10 else { return }
            stableCount = 0
            current = min(current + mamimumVideoBitRate / 10, mamimumVideoBitRate)
        case .publishInsufficientBWOccured:
            stableCount = 0
            current = max(current * 7 / 10, minimumVideoBitRate)
        case .reset:
            stableCount = 0
            current = mamimumVideoBitRate
        }
        encoder.setBitRate(current)
    }
}
#endif
