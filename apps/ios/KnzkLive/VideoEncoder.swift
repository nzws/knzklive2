#if canImport(ScreenCaptureKit) && !targetEnvironment(simulator)
import CoreMedia
import Foundation
import os
import VideoToolbox

/// 映像を H.264 に圧縮する。
///
/// 裏に回ると圧縮だけが失敗し続けることがある。失敗を記録し、間隔を空けて作り直す。
/// 同じ方式で失敗が続いたら次の方式を試し、動いた方式を使い続ける。
final class VideoEncoder: @unchecked Sendable {
    private enum Mode: Int, CaseIterable {
        case lowLatency
        case standard
        case software

        var label: String {
            switch self {
            case .lowLatency: "低遅延"
            case .standard: "標準"
            case .software: "ソフトウェア"
            }
        }

        var specification: CFDictionary? {
            switch self {
            case .lowLatency:
                [kVTVideoEncoderSpecification_EnableLowLatencyRateControl: true] as CFDictionary
            case .standard:
                nil
            case .software:
                [kVTVideoEncoderSpecification_EnableHardwareAcceleratedVideoEncoder: false] as CFDictionary
            }
        }

        var next: Mode {
            Mode(rawValue: rawValue + 1) ?? .lowLatency
        }
    }

    struct Statistics {
        var encoded = 0
        var dropped = 0
        var failed = 0
    }

    private static let failuresPerMode = 3
    /// 圧縮に渡してもこの秒数だけ何も返らなければ、失敗として扱う
    private static let responseTimeout = 2.0
    /// 送信を待つフレームの上限。約 2 秒分
    private static let maximumWaitingFrames = 60

    // 以下の状態はすべてこのキューの上で触る
    private let queue = DispatchQueue(label: "me.knzk.live.encoder", qos: .userInteractive)
    private let size: CGSize
    private let onEvent: @Sendable (String) -> Void
    private let fitter: FrameFitter
    private var bitRate: Int
    private var output: AsyncStream<CMSampleBuffer>.Continuation?
    private var needsKeyFrame = true

    private var session: VTCompressionSession?
    /// 作り直す前のセッションから遅れて届いた結果を見分ける
    private var generation = 0
    private var mode = Mode.lowLatency
    private var consecutiveFailures = 0
    private var retryAt = 0.0
    private var waitingSince: Double?
    private var lastFailure = ""
    private var lastFailureLoggedAt = 0.0
    private var statistics = Statistics()

    init(size: CGSize, bitRate: Int, onEvent: @escaping @Sendable (String) -> Void) {
        self.size = size
        self.bitRate = bitRate
        self.onEvent = onEvent
        fitter = FrameFitter(size: size, onEvent: onEvent)
    }

    /// 圧縮した映像の受け取りを始める。必ずキーフレームから始まる。
    func attach() -> AsyncStream<CMSampleBuffer> {
        let (stream, continuation) = AsyncStream<CMSampleBuffer>.makeStream(
            bufferingPolicy: .bufferingOldest(Self.maximumWaitingFrames)
        )
        queue.sync {
            output?.finish()
            output = continuation
            // 前の接続のために圧縮していたフレームは、遅れて届いても使わない
            generation += 1
            needsKeyFrame = true
            waitingSince = nil
        }
        return stream
    }

    func detach() {
        queue.sync {
            output?.finish()
            output = nil
        }
    }

    func invalidate() {
        detach()
        queue.sync { discardSession() }
    }

    func setBitRate(_ bitRate: Int) {
        queue.sync {
            guard self.bitRate != bitRate else { return }
            self.bitRate = bitRate
            if let session { applyBitRate(to: session) }
        }
    }

    /// 前回呼んでからの数
    func takeStatistics() -> Statistics {
        queue.sync {
            defer { statistics = Statistics() }
            return statistics
        }
    }

    func encode(_ sample: CMSampleBuffer) {
        queue.sync {
            // つながっていない間は圧縮しない
            guard output != nil, let source = sample.imageBuffer else { return }
            let now = Self.now
            if let waitingSince, now - waitingSince > Self.responseTimeout {
                fail("結果が返ってこない")
            }
            guard now >= retryAt, let frame = fitter.fit(source) else { return }
            guard let session = session ?? makeSession(for: frame) else { return }

            let generation = generation
            let properties =
                needsKeyFrame
                ? [kVTEncodeFrameOptionKey_ForceKeyFrame: true] as CFDictionary
                : nil
            if waitingSince == nil { waitingSince = now }
            let status = VTCompressionSessionEncodeFrame(
                session,
                imageBuffer: frame,
                presentationTimeStamp: sample.presentationTimeStamp,
                duration: .invalid,
                frameProperties: properties,
                infoFlagsOut: nil
            ) { [weak self] status, flags, encoded in
                guard let self else { return }
                // EncodeFrame の中から呼ばれることもあるので sync にしない
                self.queue.async {
                    self.receive(encoded, status: status, flags: flags, generation: generation)
                }
            }
            if status != noErr { fail("EncodeFrame \(status)") }
        }
    }

    private func receive(_ sample: CMSampleBuffer?, status: OSStatus, flags: VTEncodeInfoFlags, generation: Int) {
        guard generation == self.generation else { return }
        guard status == noErr else {
            fail("圧縮結果 \(status)")
            return
        }
        guard let sample, !flags.contains(.frameDropped) else {
            statistics.dropped += 1
            return
        }
        waitingSince = nil
        statistics.encoded += 1
        if !lastFailure.isEmpty {
            onEvent("映像の圧縮が戻りました (\(mode.label))")
            lastFailure = ""
        }
        consecutiveFailures = 0

        if needsKeyFrame {
            guard sample.isKeyFrame else { return }
            needsKeyFrame = false
        }
        if case .dropped? = output?.yield(sample) {
            // 途中が抜けると続きを再生できないので、次はキーフレームから送る
            statistics.dropped += 1
            needsKeyFrame = true
        }
    }

    private func fail(_ reason: String) {
        statistics.failed += 1
        consecutiveFailures += 1
        discardSession()
        let now = Self.now
        retryAt = now + min(0.25 * Double(consecutiveFailures), 2)

        // 同じ失敗が続くときは 10 秒に 1 回だけ残す
        let failure = "\(mode.label): \(reason)"
        if failure != lastFailure || now - lastFailureLoggedAt >= 10 {
            onEvent("⚠️ 映像を圧縮できません (\(failure))")
            lastFailure = failure
            lastFailureLoggedAt = now
        }
        if consecutiveFailures.isMultiple(of: Self.failuresPerMode) { mode = mode.next }
    }

    private func discardSession() {
        generation += 1
        waitingSince = nil
        needsKeyFrame = true
        if let session { VTCompressionSessionInvalidate(session) }
        session = nil
    }

    private func makeSession(for frame: CVPixelBuffer) -> VTCompressionSession? {
        var created: VTCompressionSession?
        let status = VTCompressionSessionCreate(
            allocator: nil,
            width: Int32(size.width),
            height: Int32(size.height),
            codecType: kCMVideoCodecType_H264,
            encoderSpecification: mode.specification,
            imageBufferAttributes: [
                kCVPixelBufferPixelFormatTypeKey: CVPixelBufferGetPixelFormatType(frame)
            ] as CFDictionary,
            compressedDataAllocator: nil,
            outputCallback: nil,
            refcon: nil,
            compressionSessionOut: &created
        )
        guard status == noErr, let created else {
            fail("作成 \(status)")
            return nil
        }

        var properties: [CFString: Any] = [
            kVTCompressionPropertyKey_RealTime: true,
            kVTCompressionPropertyKey_ProfileLevel: kVTProfileLevel_H264_High_AutoLevel,
            kVTCompressionPropertyKey_H264EntropyMode: kVTH264EntropyMode_CABAC,
            kVTCompressionPropertyKey_AllowFrameReordering: false,
            kVTCompressionPropertyKey_MaxKeyFrameIntervalDuration: BroadcastSettings.keyFrameInterval,
            kVTCompressionPropertyKey_ExpectedFrameRate: BroadcastSettings.frameRate
        ]
        for (attachment, property) in [
            (kCVImageBufferColorPrimariesKey, kVTCompressionPropertyKey_ColorPrimaries),
            (kCVImageBufferTransferFunctionKey, kVTCompressionPropertyKey_TransferFunction),
            (kCVImageBufferYCbCrMatrixKey, kVTCompressionPropertyKey_YCbCrMatrix)
        ] {
            if let value = CVBufferCopyAttachment(frame, attachment, nil) { properties[property] = value }
        }
        for (key, value) in properties {
            let status = VTSessionSetProperty(created, key: key, value: value as CFTypeRef)
            if status != noErr { onEvent("圧縮の設定を使えません (\(mode.label)): \(key) \(status)") }
        }
        applyBitRate(to: created)

        let prepared = VTCompressionSessionPrepareToEncodeFrames(created)
        guard prepared == noErr else {
            VTCompressionSessionInvalidate(created)
            fail("準備 \(prepared)")
            return nil
        }
        session = created
        return created
    }

    private func applyBitRate(to session: VTCompressionSession) {
        // 1 秒あたりのバイト数の上限。一時的に平均の 1.5 倍まで許す
        let limits = [Double(bitRate) / 8 * 1.5, 1] as CFArray
        for (key, value) in [
            (kVTCompressionPropertyKey_AverageBitRate, bitRate as CFNumber),
            (kVTCompressionPropertyKey_DataRateLimits, limits)
        ] as [(CFString, CFTypeRef)] {
            let status = VTSessionSetProperty(session, key: key, value: value)
            if status != noErr { onEvent("圧縮の設定を使えません (\(mode.label)): \(key) \(status)") }
        }
    }

    private static var now: Double { CMClock.hostTimeClock.time.seconds }
}

private extension CMSampleBuffer {
    var isKeyFrame: Bool {
        guard
            let attachments = CMSampleBufferGetSampleAttachmentsArray(self, createIfNecessary: false)
                as? [[CFString: Any]]
        else { return true }
        return attachments.first?[kCMSampleAttachmentKey_NotSync] as? Bool != true
    }
}
#endif
