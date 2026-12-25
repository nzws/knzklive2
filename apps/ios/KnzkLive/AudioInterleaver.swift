#if canImport(ScreenCaptureKit) && !targetEnvironment(simulator)
import AVFoundation
import CoreMedia

/// 左右が別々に入った音を、交互に並べた形に直す。
///
/// iOS のミキサーは出力に左右別々の形式を使えない (-10868)。HaishinKit は主になる音の形式を
/// そのまま出力に使うので、アプリの音だけを送ると音がまったく出なくなる。
final class AudioInterleaver {
    /// 届いた時刻がこの秒数以上進んでいたら、途切れたとみなして無音で埋めてもらう
    private static let maximumDrift = 0.01

    private var nextSampleTime: AVAudioFramePosition?

    /// 直す必要がない音には nil を返す
    func convert(_ sample: CMSampleBuffer) -> (buffer: AVAudioPCMBuffer, time: AVAudioTime)? {
        guard let source = sample.formatDescription?.audioStreamBasicDescription,
            source.mFormatID == kAudioFormatLinearPCM,
            source.mFormatFlags & kAudioFormatFlagIsNonInterleaved != 0,
            source.mFormatFlags & kAudioFormatFlagIsFloat != 0,
            source.mBitsPerChannel == 32,
            let format = AVAudioFormat(
                commonFormat: .pcmFormatFloat32,
                sampleRate: source.mSampleRate,
                channels: source.mChannelsPerFrame,
                interleaved: true
            ),
            let buffer = AVAudioPCMBuffer(
                pcmFormat: format,
                frameCapacity: AVAudioFrameCount(sample.numSamples)
            )
        else { return nil }
        buffer.frameLength = buffer.frameCapacity
        guard
            let output = buffer.mutableAudioBufferList.pointee.mBuffers.mData?
                .assumingMemoryBound(to: Float.self)
        else { return nil }

        let channels = Int(source.mChannelsPerFrame)
        let copied: Void? = try? sample.withAudioBufferList { list, _ in
            for (channel, plane) in list.enumerated() where channel < channels {
                guard let input = plane.mData?.assumingMemoryBound(to: Float.self) else { continue }
                let count = min(sample.numSamples, Int(plane.mDataByteSize) / MemoryLayout<Float>.size)
                for frame in 0..<count { output[frame * channels + channel] = input[frame] }
            }
        }
        guard copied != nil else { return nil }

        let seconds = sample.presentationTimeStamp.seconds
        let measured = AVAudioFramePosition((seconds * source.mSampleRate).rounded())
        var sampleTime = nextSampleTime ?? measured
        // 丸めの誤差で細かい無音が入らないよう、大きく進んだときだけ合わせ直す
        if Double(measured - sampleTime) > Self.maximumDrift * source.mSampleRate { sampleTime = measured }
        nextSampleTime = sampleTime + AVAudioFramePosition(buffer.frameLength)
        return (
            buffer,
            AVAudioTime(
                hostTime: AVAudioTime.hostTime(forSeconds: seconds),
                sampleTime: sampleTime,
                atRate: source.mSampleRate
            )
        )
    }
}
#endif
