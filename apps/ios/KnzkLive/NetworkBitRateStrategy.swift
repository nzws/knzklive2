import HaishinKit

/// 送信が詰まったら映像のビットレートを下げ、落ち着いたら少しずつ戻す。
actor NetworkBitRateStrategy: StreamBitRateStrategy {
    let mamimumVideoBitRate: Int
    let mamimumAudioBitRate = 0

    private let minimumVideoBitRate = 300_000
    private var stableCount = 0

    init(maximumVideoBitRate: Int) {
        mamimumVideoBitRate = maximumVideoBitRate
    }

    func adjustBitrate(_ event: NetworkMonitorEvent, stream: some StreamConvertible) async {
        var settings = await stream.videoSettings
        let current = settings.bitRate

        switch event {
        case .status:
            stableCount += 1
            guard current < mamimumVideoBitRate, stableCount >= 10 else { return }
            stableCount = 0
            settings.bitRate = min(current + mamimumVideoBitRate / 10, mamimumVideoBitRate)
        case .publishInsufficientBWOccured:
            stableCount = 0
            settings.bitRate = max(current * 7 / 10, minimumVideoBitRate)
        case .reset:
            stableCount = 0
            settings.bitRate = mamimumVideoBitRate
        }

        if settings.bitRate != current {
            try? await stream.setVideoSettings(settings)
        }
    }
}
