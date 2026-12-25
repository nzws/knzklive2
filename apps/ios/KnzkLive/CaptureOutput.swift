#if canImport(ScreenCaptureKit) && !targetEnvironment(simulator)
import Accelerate
import AVFoundation
import CoreMedia
import Foundation
import ImageIO
import os
import ScreenCaptureKit
import UIKit
import VideoToolbox

/// ScreenCaptureKit から届く映像と音声を、順番を保ったまま配信側へ渡す。
///
/// 画面に動きがないと新しいフレームは届かない。途中から見た人にも映像が出るように、
/// しばらく届かなければ直前のフレームを送り直す。
final class CaptureOutput: NSObject, SCStreamOutput, @unchecked Sendable {
    let video = AsyncStream<CMSampleBuffer>.makeStream(bufferingPolicy: .bufferingNewest(2))
    let appAudio = AsyncStream<CMSampleBuffer>.makeStream(bufferingPolicy: .bufferingNewest(16))
    // 途切れたときに無音をまとめて足すので、多めに持つ
    let microphone = AsyncStream<CMSampleBuffer>.makeStream(bufferingPolicy: .bufferingNewest(64))

    /// 映像の状態はすべてこのキューの上で触る
    let videoQueue = DispatchQueue(label: "me.knzk.live.capture.video", qos: .userInteractive)
    let audioQueue = DispatchQueue(label: "me.knzk.live.capture.audio", qos: .userInteractive)

    private static let repeatAfter = 0.2
    /// これより短い間隔で届いたフレームは送らない。届く時刻の揺れで落としすぎないよう少し短くする
    private static let minimumInterval = 0.75 / Double(BroadcastSettings.frameRate)

    private let onEvent: @Sendable (String) -> Void
    private let rotator: FrameRotator
    private let deviceOrientation = OSAllocatedUnfairLock<UIDeviceOrientation>(initialState: .unknown)
    private var lastOrientationSummary = ""
    private let appAudioProbe: AudioProbe
    private let microphoneProbe: AudioProbe
    private let capturedFrames = OSAllocatedUnfairLock(initialState: 0)
    private var lastFrame: CVPixelBuffer?
    private var lastTime = CMTime.invalid
    private var repeatTimer: DispatchSourceTimer?
    /// audioQueue の上だけで触る
    private var microphoneGap = MicrophoneGap()
    private var gapTimer: DispatchSourceTimer?

    init(onEvent: @escaping @Sendable (String) -> Void) {
        self.onEvent = onEvent
        rotator = FrameRotator(onEvent: onEvent)
        appAudioProbe = AudioProbe(name: "アプリの音", onEvent: onEvent)
        microphoneProbe = AudioProbe(name: "マイク", onEvent: onEvent)
        super.init()
        let timer = DispatchSource.makeTimerSource(queue: videoQueue)
        timer.schedule(deadline: .now() + .milliseconds(100), repeating: .milliseconds(100))
        timer.setEventHandler { [weak self] in self?.repeatFrameIfIdle() }
        timer.resume()
        repeatTimer = timer

        let gapTimer = DispatchSource.makeTimerSource(queue: audioQueue)
        gapTimer.schedule(deadline: .now() + .milliseconds(100), repeating: .milliseconds(100))
        gapTimer.setEventHandler { [weak self] in
            guard let self else { return }
            for silence in self.microphoneGap.fill(until: CMClock.hostTimeClock.time) {
                self.microphone.continuation.yield(silence)
            }
        }
        gapTimer.resume()
        self.gapTimer = gapTimer
    }

    /// 前回呼んでから取り込んだフレーム数
    func takeCapturedFrameCount() -> Int {
        capturedFrames.withLock { count in
            defer { count = 0 }
            return count
        }
    }

    /// 前回呼んでから届いた音の数と大きさ
    func takeAudioSummary() -> String {
        "\(appAudioProbe.takeSummary()) / \(microphoneProbe.takeSummary())"
    }

    /// 端末の持ち方。フレームに向きの情報がないときに、どちらへ倒れているかを補う
    func setDeviceOrientation(_ orientation: UIDeviceOrientation) {
        guard orientation.isPortrait || orientation.isLandscape else { return }
        deviceOrientation.withLock { $0 = orientation }
    }

    /// マイクの音が最初から届かないときも、無音で埋める
    func expectMicrophone() {
        audioQueue.async { [self] in microphoneGap.prepare(at: CMClock.hostTimeClock.time) }
    }

    func finish() {
        videoQueue.async { [self] in
            repeatTimer?.cancel()
            repeatTimer = nil
            lastFrame = nil
        }
        audioQueue.async { [self] in
            gapTimer?.cancel()
            gapTimer = nil
        }
        video.continuation.finish()
        appAudio.continuation.finish()
        microphone.continuation.finish()
    }

    func stream(_ stream: SCStream, didOutputSampleBuffer sampleBuffer: CMSampleBuffer, of type: SCStreamOutputType) {
        let isUsable = sampleBuffer.isValid && sampleBuffer.dataReadiness == .ready
        switch type {
        case .audio: appAudioProbe.receive(sampleBuffer, isUsable: isUsable)
        case .microphone: microphoneProbe.receive(sampleBuffer, isUsable: isUsable)
        default: break
        }
        guard isUsable else { return }
        switch type {
        case .screen: handleVideo(sampleBuffer)
        case .audio:
            if case .dropped = appAudio.continuation.yield(sampleBuffer) { appAudioProbe.didOverflow() }
        case .microphone:
            guard microphoneGap.accept(sampleBuffer) else { return }
            if case .dropped = microphone.continuation.yield(sampleBuffer) { microphoneProbe.didOverflow() }
        @unknown default: break
        }
    }

    private func handleVideo(_ sampleBuffer: CMSampleBuffer) {
        guard let attachments = CMSampleBufferGetSampleAttachmentsArray(sampleBuffer, createIfNecessary: false)
                as? [[SCStreamFrameInfo: Any]],
              let info = attachments.first,
              let status = info[.status] as? Int, status == SCFrameStatus.complete.rawValue,
              let pixelBuffer = sampleBuffer.imageBuffer else { return }

        let orientation = frameOrientation(of: sampleBuffer, info: info, pixelBuffer: pixelBuffer)
        guard let frame = rotator.upright(pixelBuffer, orientation: orientation) else { return }

        capturedFrames.withLock { $0 += 1 }
        lastFrame = frame
        let time = sampleBuffer.presentationTimeStamp
        // ここで見送ったフレームも、次が届かなければ repeatFrameIfIdle が送る
        guard !lastTime.isValid || (time - lastTime).seconds >= Self.minimumInterval else { return }
        send(frame, at: time)
    }

    /// 正しい向きにするのに必要な回転を調べる。
    ///
    /// フレームに付いた向きの情報を使う。情報がないか「上」のままなのに、画面が横長で
    /// フレームが縦長なら、端末の持ち方から倒れている向きを決める。
    private func frameOrientation(
        of sampleBuffer: CMSampleBuffer,
        info: [SCStreamFrameInfo: Any],
        pixelBuffer: CVPixelBuffer
    ) -> CGImagePropertyOrientation {
        let attached: Any? = info[.videoOrientation]
            ?? CMGetAttachment(
                sampleBuffer,
                key: SCStreamFrameInfo.videoOrientation.rawValue as CFString,
                attachmentModeOut: nil
            )
        let reported = (attached as? NSNumber)
            .flatMap { CGImagePropertyOrientation(rawValue: $0.uint32Value) }
        let screen = rect(info[.screenRect])
        let content = rect(info[.contentRect])
        let width = CVPixelBufferGetWidth(pixelBuffer)
        let height = CVPixelBufferGetHeight(pixelBuffer)
        let device = deviceOrientation.withLock { $0 }

        var orientation = reported ?? .up
        if orientation == .up, height > width, let screen, screen.width > screen.height {
            // 端末の上側が左にあると、画面の上側はフレームの右を向く
            orientation = device == .landscapeRight ? .left : .right
        }

        let attachedText = attached.map { "\($0) \(type(of: $0))" } ?? "なし"
        let summary = "向き: 情報 \(attachedText) / フレーム \(width)x\(height)"
            + " / 画面 \(describe(screen)) / 内容 \(describe(content))"
            + " / 端末 \(device.rawValue) → \(orientation.rawValue)"
        if summary != lastOrientationSummary {
            lastOrientationSummary = summary
            onEvent(summary)
        }
        return orientation
    }

    private func rect(_ value: Any?) -> CGRect? {
        guard let value else { return nil }
        if let rect = value as? CGRect { return rect }
        return (value as? NSDictionary).flatMap { CGRect(dictionaryRepresentation: $0) }
    }

    private func describe(_ rect: CGRect?) -> String {
        rect.map { "\(Int($0.width))x\(Int($0.height))" } ?? "なし"
    }

    private func repeatFrameIfIdle() {
        guard let lastFrame, lastTime.isValid else { return }
        let now = CMClock.hostTimeClock.time
        guard (now - lastTime).seconds >= Self.repeatAfter else { return }
        send(lastFrame, at: now)
    }

    private func send(_ frame: CVPixelBuffer, at time: CMTime) {
        // 送り直した直後に少し前の時刻のフレームが届くことがある
        guard !lastTime.isValid || time > lastTime else { return }
        guard let format = try? CMVideoFormatDescription(imageBuffer: frame) else { return }
        let timing = CMSampleTimingInfo(
            duration: .invalid,
            presentationTimeStamp: time,
            decodeTimeStamp: .invalid
        )
        guard let sample = try? CMSampleBuffer(
            imageBuffer: frame,
            formatDescription: format,
            sampleTiming: timing
        ) else { return }
        lastTime = time
        video.continuation.yield(sample)
    }
}

/// 電話などでマイクの音が届かない間を、無音で埋める。
///
/// 混ぜた音はマイクの音が届いたときにだけ出てくるので、マイクが止まるとアプリの音まで止まってしまう。
private struct MicrophoneGap {
    /// この秒数より長く届かなければ埋め始める。ふだんは約 0.02 秒ごとに届く
    private static let threshold = 0.3
    /// 戻ってきた音と重ならないように、今より少し前までを埋める
    private static let margin = 0.1

    private var format: CMFormatDescription?
    private var sampleCount = 0
    private var byteCount = 0
    private var duration = CMTime.invalid
    private var end = CMTime.invalid
    private var isFilling = false

    /// 本物の音が届くまでは、よくある形式で代わりをする
    mutating func prepare(at now: CMTime) {
        guard format == nil else { return }
        sampleCount = 960
        byteCount = sampleCount * MemoryLayout<Float>.size
        duration = CMTime(value: CMTimeValue(sampleCount), timescale: 48_000)
        // 始めてから約 1 秒は待つ
        end = now + CMTime(seconds: 0.7, preferredTimescale: 48_000)
        format = AVAudioFormat(standardFormatWithSampleRate: 48_000, channels: 1)?.formatDescription
    }

    /// - Returns: 無音で埋めたところに遅れて届いた音なら false
    mutating func accept(_ sample: CMSampleBuffer) -> Bool {
        if isFilling, sample.presentationTimeStamp < end { return false }
        guard let rate = sample.formatDescription?.audioStreamBasicDescription?.mSampleRate, rate > 0,
              sample.numSamples > 0, let data = sample.dataBuffer else { return true }
        isFilling = false
        format = sample.formatDescription
        sampleCount = sample.numSamples
        byteCount = CMBlockBufferGetDataLength(data)
        duration = CMTime(value: CMTimeValue(sampleCount), timescale: CMTimeScale(rate))
        end = sample.presentationTimeStamp + duration
        return true
    }

    mutating func fill(until now: CMTime) -> [CMSampleBuffer] {
        guard end.isValid, isFilling || (now - end).seconds > Self.threshold else { return [] }
        isFilling = true
        var silences: [CMSampleBuffer] = []
        while (now - end).seconds > Self.margin + duration.seconds, let silence = makeSilence(at: end) {
            silences.append(silence)
            end = end + duration
        }
        return silences
    }

    private func makeSilence(at time: CMTime) -> CMSampleBuffer? {
        guard let format else { return nil }
        var block: CMBlockBuffer?
        guard CMBlockBufferCreateWithMemoryBlock(
            allocator: nil, memoryBlock: nil, blockLength: byteCount, blockAllocator: nil, customBlockSource: nil,
            offsetToData: 0, dataLength: byteCount, flags: kCMBlockBufferAssureMemoryNowFlag, blockBufferOut: &block
        ) == noErr, let block,
            CMBlockBufferFillDataBytes(
                with: 0, blockBuffer: block, offsetIntoDestination: 0, dataLength: byteCount
            ) == noErr else { return nil }
        var sample: CMSampleBuffer?
        CMAudioSampleBufferCreateReadyWithPacketDescriptions(
            allocator: nil, dataBuffer: block, formatDescription: format, sampleCount: sampleCount,
            presentationTimeStamp: time, packetDescriptions: nil, sampleBufferOut: &sample
        )
        return sample
    }
}

/// 音が iOS から届いているかを確かめるための記録。中身は残さず、数と大きさだけを見る。
private final class AudioProbe: @unchecked Sendable {
    private struct State {
        var hasReceived = false
        var received = 0
        var discarded = 0
        var overflowed = 0
        var peak: Float = 0
        var lastArrival = CMTime.invalid
    }

    /// 音がこの秒数より長く届かなかったら記録する。ふだんは約 0.02 秒ごとに届く
    private static let longGap = 0.3

    private let name: String
    private let onEvent: @Sendable (String) -> Void
    private let state = OSAllocatedUnfairLock(initialState: State())

    init(name: String, onEvent: @escaping @Sendable (String) -> Void) {
        self.name = name
        self.onEvent = onEvent
    }

    func receive(_ sampleBuffer: CMSampleBuffer, isUsable: Bool) {
        let peak = isUsable ? Self.peak(of: sampleBuffer) : 0
        let now = CMClock.hostTimeClock.time
        let gap = state.withLock { state in
            defer { state.lastArrival = now }
            return state.lastArrival.isValid ? (now - state.lastArrival).seconds : 0
        }
        if gap > Self.longGap {
            onEvent("⚠️ \(name): \(String(format: "%.1f", gap)) 秒間、iOS から音が届きませんでした")
        }
        let isFirst = state.withLock { state in
            defer { state.hasReceived = true }
            state.received += 1
            if !isUsable { state.discarded += 1 }
            state.peak = max(state.peak, peak)
            return !state.hasReceived
        }
        guard isFirst else { return }
        let format = sampleBuffer.formatDescription?.audioStreamBasicDescription.map {
            "\(Int($0.mSampleRate)) Hz \($0.mChannelsPerFrame) ch \($0.mBitsPerChannel) bit 形式 \($0.mFormatFlags)"
        }
        onEvent("\(name): 最初の音が届きました (\(format ?? "形式不明") / 使える: \(isUsable))")
    }

    /// 混ぜる処理が追いつかず、古い音を捨てた
    func didOverflow() { state.withLock { $0.overflowed += 1 } }

    func takeSummary() -> String {
        let taken = state.withLock { state in
            defer { state = State(hasReceived: state.hasReceived, lastArrival: state.lastArrival) }
            return state
        }
        let level = taken.peak > 0 ? "\(Int(20 * log10(taken.peak))) dB" : "無音"
        return "\(name) \(taken.received) 個 (破棄 \(taken.discarded)、あふれ \(taken.overflowed)、最大 \(level))"
    }

    private static func peak(of sampleBuffer: CMSampleBuffer) -> Float {
        guard let format = sampleBuffer.formatDescription?.audioStreamBasicDescription else { return 0 }
        let isFloat = format.mFormatFlags & kAudioFormatFlagIsFloat != 0
        var peak: Float = 0
        try? sampleBuffer.withAudioBufferList { buffers, _ in
            for buffer in buffers {
                guard let data = buffer.mData else { continue }
                let bytes = Int(buffer.mDataByteSize)
                if isFloat, format.mBitsPerChannel == 32 {
                    var value: Float = 0
                    let count = bytes / MemoryLayout<Float>.size
                    vDSP_maxmgv(data.assumingMemoryBound(to: Float.self), 1, &value, vDSP_Length(count))
                    peak = max(peak, value)
                } else if format.mBitsPerChannel == 16 {
                    let count = bytes / MemoryLayout<Int16>.size
                    let samples = UnsafeBufferPointer(start: data.assumingMemoryBound(to: Int16.self), count: count)
                    for sample in samples { peak = max(peak, abs(Float(sample)) / 32768) }
                }
            }
        }
        return peak
    }
}

/// 端末を横にしたとき、縦のまま届くフレームを見た目どおりの向きに直す。
private final class FrameRotator {
    private let onEvent: @Sendable (String) -> Void
    private var session: VTPixelRotationSession?
    private var isUsingCPU = false
    private var pool: CVPixelBufferPool?
    private var poolSize = CGSize.zero
    private var poolFormat: OSType = 0

    init(onEvent: @escaping @Sendable (String) -> Void) {
        self.onEvent = onEvent
    }

    func upright(_ source: CVPixelBuffer, orientation: CGImagePropertyOrientation) -> CVPixelBuffer? {
        let rotation: CFString
        switch orientation {
        // 値は画面がどちらへ回っているかを表すので、写真の向きとは逆に戻す。
        // iPhone 15 Pro (iOS 27.3) で、左右どちらに倒しても正しい向きで届くことを確かめた
        case .right, .rightMirrored: rotation = kVTRotation_CCW90
        case .left, .leftMirrored: rotation = kVTRotation_CW90
        case .down, .downMirrored: rotation = kVTRotation_180
        default: return source
        }

        let width = CVPixelBufferGetWidth(source)
        let height = CVPixelBufferGetHeight(source)
        let size = rotation == kVTRotation_180
            ? CGSize(width: width, height: height)
            : CGSize(width: height, height: width)

        guard let destination = makeBuffer(size: size, format: CVPixelBufferGetPixelFormatType(source)) else {
            return nil
        }
        // 裏に回ると前のセッションは使えなくなるので、失敗したら 1 度だけ作り直す
        for _ in 0..<2 {
            if let session = makeSession(),
               VTSessionSetProperty(session, key: kVTPixelRotationPropertyKey_Rotation, value: rotation) == noErr,
               VTPixelRotationSessionRotateImage(session, source, destination) == noErr {
                isUsingCPU = false
                return destination
            }
            if let session { VTPixelRotationSessionInvalidate(session) }
            session = nil
        }
        let succeeded = rotateOnCPU(source, to: destination, rotation: rotation)
        if !isUsingCPU {
            isUsingCPU = true
            onEvent(succeeded ? "⚠️ 映像の回転を CPU で行います" : "⚠️ 映像を回転できません")
        }
        return succeeded ? destination : source
    }

    private func rotateOnCPU(_ source: CVPixelBuffer, to destination: CVPixelBuffer, rotation: CFString) -> Bool {
        let formats = [
            kCVPixelFormatType_420YpCbCr8BiPlanarFullRange,
            kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange
        ]
        guard formats.contains(CVPixelBufferGetPixelFormatType(source)) else { return false }
        let turns: UInt8
        switch rotation {
        case kVTRotation_CW90: turns = UInt8(kRotate90DegreesClockwise)
        case kVTRotation_CCW90: turns = UInt8(kRotate90DegreesCounterClockwise)
        default: turns = UInt8(kRotate180DegreesClockwise)
        }

        guard CVPixelBufferLockBaseAddress(source, .readOnly) == kCVReturnSuccess else { return false }
        defer { CVPixelBufferUnlockBaseAddress(source, .readOnly) }
        guard CVPixelBufferLockBaseAddress(destination, []) == kCVReturnSuccess else { return false }
        defer { CVPixelBufferUnlockBaseAddress(destination, []) }
        var input = planeBuffer(source, 0)
        var output = planeBuffer(destination, 0)
        guard vImageRotate90_Planar8(&input, &output, turns, 0, vImage_Flags(kvImageNoFlags)) == kvImageNoError
        else { return false }
        input = planeBuffer(source, 1)
        output = planeBuffer(destination, 1)
        // 色の面は 2 バイトで 1 画素なので、16 ビットの画素として回す
        guard vImageRotate90_Planar16U(&input, &output, turns, 0, vImage_Flags(kvImageNoFlags)) == kvImageNoError
        else { return false }
        CVBufferPropagateAttachments(source, destination)
        return true
    }

    private func planeBuffer(_ buffer: CVPixelBuffer, _ plane: Int) -> vImage_Buffer {
        vImage_Buffer(
            data: CVPixelBufferGetBaseAddressOfPlane(buffer, plane),
            height: vImagePixelCount(CVPixelBufferGetHeightOfPlane(buffer, plane)),
            width: vImagePixelCount(CVPixelBufferGetWidthOfPlane(buffer, plane)),
            rowBytes: CVPixelBufferGetBytesPerRowOfPlane(buffer, plane)
        )
    }

    private func makeSession() -> VTPixelRotationSession? {
        if session == nil {
            VTPixelRotationSessionCreate(kCFAllocatorDefault, &session)
        }
        return session
    }

    private func makeBuffer(size: CGSize, format: OSType) -> CVPixelBuffer? {
        if pool == nil || poolSize != size || poolFormat != format {
            pool = nil
            CVPixelBufferPoolCreate(nil, nil, [
                kCVPixelBufferWidthKey: Int(size.width),
                kCVPixelBufferHeightKey: Int(size.height),
                kCVPixelBufferPixelFormatTypeKey: format,
                kCVPixelBufferIOSurfacePropertiesKey: [:] as CFDictionary
            ] as CFDictionary, &pool)
            poolSize = size
            poolFormat = format
        }
        guard let pool else { return nil }
        var buffer: CVPixelBuffer?
        // 送信が詰まってもメモリを使い続けないよう、枚数に上限を付ける
        CVPixelBufferPoolCreatePixelBufferWithAuxAttributes(
            nil, pool, [kCVPixelBufferPoolAllocationThresholdKey: 8] as CFDictionary, &buffer
        )
        return buffer
    }
}
#endif
