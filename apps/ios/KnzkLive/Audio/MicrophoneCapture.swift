import AVFoundation
import Synchronization

/// マイクの音を、48 kHz モノラルの短いかたまりで取り出す。
///
/// カメラで撮影しても止まらないよう、AVCaptureSession ではなく AVAudioEngine を使う。
/// installTap は 0.1 秒ほどまとめて届くので、遅延の少ない AVAudioSinkNode で受け取る。
final class MicrophoneCapture: @unchecked Sendable {
    static let sampleRate = 48_000.0
    static let format = AVAudioFormat(
        commonFormat: .pcmFormatFloat32, sampleRate: sampleRate, channels: 1, interleaved: true
    )!

    struct Chunk: @unchecked Sendable {
        let buffer: AVAudioPCMBuffer
        let hostTime: UInt64
    }

    let chunks: AsyncStream<Chunk>
    private let continuation: AsyncStream<Chunk>.Continuation
    private var engine: AVAudioEngine?

    init() {
        (chunks, continuation) = AsyncStream.makeStream(bufferingPolicy: .bufferingNewest(100))
    }

    /// 入力の機器が変わったときは、もう一度呼ぶと新しい形式で作り直す
    func start() throws {
        stop()
        let engine = AVAudioEngine()
        let input = engine.inputNode
        let format = input.outputFormat(forBus: 0)
        guard format.sampleRate > 0, format.channelCount > 0 else {
            throw ServiceError(message: "マイクを使えません。ほかのアプリが使っていないか確認してください。")
        }
        let continuation = self.continuation
        let sink = AVAudioSinkNode { time, frames, list in
            guard let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: frames) else { return noErr }
            buffer.frameLength = frames
            let source = UnsafeMutableAudioBufferListPointer(UnsafeMutablePointer(mutating: list))
            let target = UnsafeMutableAudioBufferListPointer(buffer.mutableAudioBufferList)
            for (from, to) in zip(source, target) {
                guard let input = from.mData, let output = to.mData else { continue }
                memcpy(output, input, Int(min(from.mDataByteSize, to.mDataByteSize)))
            }
            continuation.yield(Chunk(buffer: buffer, hostTime: time.pointee.mHostTime))
            return noErr
        }
        engine.attach(sink)
        engine.connect(input, to: sink, format: format)
        engine.prepare()
        try engine.start()
        self.engine = engine
    }

    func stop() {
        engine?.stop()
        engine = nil
    }

    func finish() {
        stop()
        continuation.finish()
    }

    var isRunning: Bool { engine?.isRunning ?? false }
}

/// 形式を揃え、ミュートと音量の計測をして、途切れない時刻を付ける
final class MicrophoneProcessor {
    struct Output {
        let buffer: AVAudioPCMBuffer
        let time: AVAudioTime
    }

    /// 届いた時刻がこの秒数以上進んでいたら、途切れたとみなして無音で埋めてもらう
    private static let maximumDrift = 0.05

    private let level: MicrophoneLevel
    private var converter: AVAudioConverter?
    /// アプリごと止められていたときなど、これより長い途切れは埋めずに詰める。埋めると大量の無音が一度にできる
    private static let maximumGap = 5.0

    private var nextSampleTime: AVAudioFramePosition?
    private var skipped: AVAudioFramePosition = 0

    init(level: MicrophoneLevel) { self.level = level }

    func process(_ chunk: MicrophoneCapture.Chunk) -> Output? {
        guard let buffer = convert(chunk.buffer), buffer.frameLength > 0,
            let samples = buffer.floatChannelData?[0]
        else { return nil }
        let count = Int(buffer.frameLength)
        if level.isMuted {
            samples.update(repeating: 0, count: count)
            level.report(0)
        } else {
            var peak: Float = 0
            for index in 0..<count { peak = max(peak, abs(samples[index])) }
            level.report(peak)
        }
        return Output(buffer: buffer, time: time(hostTime: chunk.hostTime, frames: buffer.frameLength))
    }

    /// 電話などでマイクが使えない間も、サーバーに切られないよう無音を送る
    func silence(seconds: Double) -> Output? {
        let frames = AVAudioFrameCount(seconds * MicrophoneCapture.sampleRate)
        guard let buffer = AVAudioPCMBuffer(pcmFormat: MicrophoneCapture.format, frameCapacity: frames),
            let samples = buffer.floatChannelData?[0]
        else { return nil }
        buffer.frameLength = frames
        samples.update(repeating: 0, count: Int(frames))
        level.report(0)
        return Output(buffer: buffer, time: time(hostTime: mach_absolute_time(), frames: frames))
    }

    private func convert(_ input: AVAudioPCMBuffer) -> AVAudioPCMBuffer? {
        if converter?.inputFormat != input.format {
            converter = AVAudioConverter(from: input.format, to: MicrophoneCapture.format)
            // 入力が複数ある機器でも、片方の声が消えないように混ぜる
            converter?.downmix = input.format.channelCount > 1
        }
        let ratio = MicrophoneCapture.sampleRate / input.format.sampleRate
        let capacity = AVAudioFrameCount(Double(input.frameLength) * ratio) + 64
        guard let converter,
            let output = AVAudioPCMBuffer(pcmFormat: MicrophoneCapture.format, frameCapacity: capacity)
        else {
            return nil
        }
        var isConsumed = false
        let status = converter.convert(to: output, error: nil) { _, status in
            guard !isConsumed else {
                status.pointee = .noDataNow
                return nil
            }
            isConsumed = true
            status.pointee = .haveData
            return input
        }
        return status == .error ? nil : output
    }

    private func time(hostTime: UInt64, frames: AVAudioFrameCount) -> AVAudioTime {
        let seconds = AVAudioTime.seconds(forHostTime: hostTime)
        var measured = AVAudioFramePosition((seconds * MicrophoneCapture.sampleRate).rounded()) - skipped
        var sampleTime = nextSampleTime ?? measured
        if Double(measured - sampleTime) > Self.maximumGap * MicrophoneCapture.sampleRate {
            skipped += measured - sampleTime
            measured = sampleTime
        }
        if Double(measured - sampleTime) > Self.maximumDrift * MicrophoneCapture.sampleRate { sampleTime = measured }
        nextSampleTime = sampleTime + AVAudioFramePosition(frames)
        return AVAudioTime(hostTime: hostTime, sampleTime: sampleTime, atRate: MicrophoneCapture.sampleRate)
    }
}

/// 音の処理と画面の間で、ミュートと音量を受け渡す
final class MicrophoneLevel: Sendable {
    private struct Values {
        var isMuted = false
        var peak: Float = 0
        var maximum: Float = 0
        var count = 0
    }

    private let values = Mutex(Values())

    var isMuted: Bool {
        get { values.withLock { $0.isMuted } }
        set { values.withLock { $0.isMuted = newValue } }
    }

    /// 0 から 1。人の声が動いて見えるよう、-50 dB を 0 にする
    var normalized: Double {
        let peak = values.withLock { $0.peak }
        guard peak > 0 else { return 0 }
        return min(max((20 * log10(Double(peak)) + 50) / 50, 0), 1)
    }

    func report(_ peak: Float) {
        values.withLock {
            // 上がるときはすぐ、下がるときはゆっくり
            $0.peak = max(peak, $0.peak * 0.85)
            $0.maximum = max($0.maximum, peak)
            $0.count += 1
        }
    }

    /// 前回からの件数と最大音量
    func takeSummary() -> String {
        let (count, maximum) = values.withLock { values in
            defer {
                values.count = 0
                values.maximum = 0
            }
            return (values.count, values.maximum)
        }
        return "マイク \(count) 個 (最大 \(maximum > 0 ? "\(Int(20 * log10(maximum))) dB" : "無音"))"
    }
}
