import AVFoundation
import Testing

@testable import KnzkLive

struct MicrophoneProcessorTests {
    private static let frames: AVAudioFrameCount = 480
    private let level = MicrophoneLevel()

    private func chunk(at seconds: Double) throws -> MicrophoneCapture.Chunk {
        let buffer = try #require(
            AVAudioPCMBuffer(pcmFormat: MicrophoneCapture.format, frameCapacity: Self.frames))
        buffer.frameLength = Self.frames
        try #require(buffer.floatChannelData)[0].update(repeating: 0.5, count: Int(Self.frames))
        return .init(buffer: buffer, hostTime: AVAudioTime.hostTime(forSeconds: seconds))
    }

    /// 順に渡したときに、前の終わりとの間に空いた秒数
    private func gaps(at times: [Double]) throws -> [Double] {
        let processor = MicrophoneProcessor(level: level)
        var end: AVAudioFramePosition?
        return try times.compactMap { time in
            let output = try #require(processor.process(try chunk(at: time)))
            defer { end = output.time.sampleTime + AVAudioFramePosition(output.buffer.frameLength) }
            return end.map { Double(output.time.sampleTime - $0) / MicrophoneCapture.sampleRate }
        }
    }

    @Test func 届く時刻の細かいずれは詰める() throws {
        #expect(try gaps(at: [100, 100.012, 100.018, 100.035]) == [0, 0, 0])
    }

    @Test func 途切れたら空ける() throws {
        let gap = try #require(try gaps(at: [100, 101]).first)
        #expect(abs(gap - 0.99) < 0.001)
    }

    @Test func 長い途切れは詰めて_そのあとの途切れは空ける() throws {
        let gaps = try gaps(at: [100, 160, 160.01, 161.01])
        #expect(gaps.prefix(2) == [0, 0])
        #expect(abs(gaps[2] - 0.99) < 0.001)
    }

    @Test func ミュート中は無音にする() throws {
        level.isMuted = true
        let output = try #require(MicrophoneProcessor(level: level).process(try chunk(at: 100)))
        let samples = UnsafeBufferPointer(
            start: try #require(output.buffer.floatChannelData)[0], count: Int(output.buffer.frameLength))
        #expect(!samples.isEmpty)
        #expect(samples.allSatisfy { $0 == 0 })
        #expect(level.normalized == 0)
    }
}

struct MicrophoneGapTests {
    private func time(_ seconds: Double) -> CMTime { CMTime(seconds: seconds, preferredTimescale: 48_000) }

    @Test func 音が届かなければ無音で埋める() {
        var gap = MicrophoneGap()
        #expect(gap.fill(until: time(100)).isEmpty)
        gap.prepare(at: time(100))
        #expect(gap.fill(until: time(100.9)).isEmpty)

        let silences = gap.fill(until: time(102))
        #expect(silences.first?.presentationTimeStamp == time(100.7))
        for (previous, next) in zip(silences, silences.dropFirst()) {
            #expect(previous.presentationTimeStamp + previous.duration == next.presentationTimeStamp)
        }
        // 戻ってきた音と重ならないように、少し前で止める
        let end = silences.last.map { ($0.presentationTimeStamp + $0.duration).seconds } ?? 0
        #expect((101.8...101.9).contains(end))
    }

    @Test func 埋めたところに遅れて届いた音は捨てる() throws {
        var gap = MicrophoneGap()
        gap.prepare(at: time(100))
        let late = try #require(gap.fill(until: time(102)).last)
        let acceptsLate = gap.accept(late)
        #expect(!acceptsLate)

        var other = MicrophoneGap()
        other.prepare(at: time(102))
        let current = try #require(other.fill(until: time(104)).first)
        let acceptsCurrent = gap.accept(current)
        #expect(acceptsCurrent)
        // 届き始めたら埋めない
        #expect(gap.fill(until: time(102.9)).isEmpty)
    }
}
