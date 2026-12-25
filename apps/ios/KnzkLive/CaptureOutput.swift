#if canImport(ScreenCaptureKit) && !targetEnvironment(simulator)
import CoreMedia
import Foundation
import ImageIO
import os
import ScreenCaptureKit
import VideoToolbox

/// ScreenCaptureKit から届く映像と音声を、順番を保ったまま配信側へ渡す。
///
/// 画面に動きがないと新しいフレームは届かない。途中から見た人にも映像が出るように、
/// しばらく届かなければ直前のフレームを送り直す。
final class CaptureOutput: NSObject, SCStreamOutput, @unchecked Sendable {
    let video = AsyncStream<CMSampleBuffer>.makeStream(bufferingPolicy: .bufferingNewest(2))
    let appAudio = AsyncStream<CMSampleBuffer>.makeStream(bufferingPolicy: .bufferingNewest(16))
    let microphone = AsyncStream<CMSampleBuffer>.makeStream(bufferingPolicy: .bufferingNewest(16))

    /// 映像の状態はすべてこのキューの上で触る
    let videoQueue = DispatchQueue(label: "me.nzws.knzklive.capture.video", qos: .userInteractive)
    let audioQueue = DispatchQueue(label: "me.nzws.knzklive.capture.audio", qos: .userInteractive)

    private static let repeatAfter = 0.2
    /// これより短い間隔で届いたフレームは送らない。届く時刻の揺れで落としすぎないよう少し短くする
    private static let minimumInterval = 0.75 / Double(BroadcastSettings.frameRate)

    private let rotator = FrameRotator()
    private let capturedFrames = OSAllocatedUnfairLock(initialState: 0)
    private var lastFrame: CVPixelBuffer?
    private var lastTime = CMTime.invalid
    private var repeatTimer: DispatchSourceTimer?

    override init() {
        super.init()
        let timer = DispatchSource.makeTimerSource(queue: videoQueue)
        timer.schedule(deadline: .now() + .milliseconds(100), repeating: .milliseconds(100))
        timer.setEventHandler { [weak self] in self?.repeatFrameIfIdle() }
        timer.resume()
        repeatTimer = timer
    }

    /// 前回呼んでから取り込んだフレーム数
    func takeCapturedFrameCount() -> Int {
        capturedFrames.withLock { count in
            defer { count = 0 }
            return count
        }
    }

    func finish() {
        videoQueue.async { [self] in
            repeatTimer?.cancel()
            repeatTimer = nil
            lastFrame = nil
        }
        video.continuation.finish()
        appAudio.continuation.finish()
        microphone.continuation.finish()
    }

    func stream(_ stream: SCStream, didOutputSampleBuffer sampleBuffer: CMSampleBuffer, of type: SCStreamOutputType) {
        guard sampleBuffer.isValid, sampleBuffer.dataReadiness == .ready else { return }
        switch type {
        case .screen: handleVideo(sampleBuffer)
        case .audio: appAudio.continuation.yield(sampleBuffer)
        case .microphone: microphone.continuation.yield(sampleBuffer)
        @unknown default: break
        }
    }

    private func handleVideo(_ sampleBuffer: CMSampleBuffer) {
        guard let attachments = CMSampleBufferGetSampleAttachmentsArray(sampleBuffer, createIfNecessary: false)
                as? [[SCStreamFrameInfo: Any]],
              let info = attachments.first,
              let status = info[.status] as? Int, status == SCFrameStatus.complete.rawValue,
              let pixelBuffer = sampleBuffer.imageBuffer else { return }

        let orientation = (info[.videoOrientation] as? UInt32)
            .flatMap(CGImagePropertyOrientation.init(rawValue:)) ?? .up
        guard let frame = rotator.upright(pixelBuffer, orientation: orientation) else { return }

        capturedFrames.withLock { $0 += 1 }
        lastFrame = frame
        let time = sampleBuffer.presentationTimeStamp
        // ここで見送ったフレームも、次が届かなければ repeatFrameIfIdle が送る
        guard !lastTime.isValid || (time - lastTime).seconds >= Self.minimumInterval else { return }
        send(frame, at: time)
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

/// 端末を横にしたとき、縦のまま届くフレームを見た目どおりの向きに直す。
private final class FrameRotator {
    private var session: VTPixelRotationSession?
    private var pool: CVPixelBufferPool?
    private var poolSize = CGSize.zero
    private var poolFormat: OSType = 0

    func upright(_ source: CVPixelBuffer, orientation: CGImagePropertyOrientation) -> CVPixelBuffer? {
        let rotation: CFString
        switch orientation {
        case .right, .rightMirrored: rotation = kVTRotation_CW90
        case .left, .leftMirrored: rotation = kVTRotation_CCW90
        case .down, .downMirrored: rotation = kVTRotation_180
        default: return source
        }

        let width = CVPixelBufferGetWidth(source)
        let height = CVPixelBufferGetHeight(source)
        let size = rotation == kVTRotation_180
            ? CGSize(width: width, height: height)
            : CGSize(width: height, height: width)

        guard let session = makeSession(),
              let destination = makeBuffer(size: size, format: CVPixelBufferGetPixelFormatType(source)) else { return nil }
        VTSessionSetProperty(session, key: kVTPixelRotationPropertyKey_Rotation, value: rotation)
        guard VTPixelRotationSessionRotateImage(session, source, destination) == noErr else { return nil }
        return destination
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
