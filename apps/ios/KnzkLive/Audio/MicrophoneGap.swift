import AVFoundation
import CoreMedia

/// 電話などでマイクの音が届かない間を、無音で埋める。
///
/// 混ぜた音はマイクの音が届いたときにだけ出てくるので、マイクが止まるとアプリの音まで止まってしまう。
struct MicrophoneGap {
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
            sample.numSamples > 0, let data = sample.dataBuffer
        else { return true }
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
        guard
            CMBlockBufferCreateWithMemoryBlock(
                allocator: nil, memoryBlock: nil, blockLength: byteCount, blockAllocator: nil, customBlockSource: nil,
                offsetToData: 0, dataLength: byteCount, flags: kCMBlockBufferAssureMemoryNowFlag, blockBufferOut: &block
            ) == noErr, let block,
            CMBlockBufferFillDataBytes(
                with: 0, blockBuffer: block, offsetIntoDestination: 0, dataLength: byteCount
            ) == noErr
        else { return nil }
        var sample: CMSampleBuffer?
        CMAudioSampleBufferCreateReadyWithPacketDescriptions(
            allocator: nil, dataBuffer: block, formatDescription: format, sampleCount: sampleCount,
            presentationTimeStamp: time, packetDescriptions: nil, sampleBufferOut: &sample
        )
        return sample
    }
}
