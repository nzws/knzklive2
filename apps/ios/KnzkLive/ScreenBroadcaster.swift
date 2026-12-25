#if canImport(ScreenCaptureKit) && !targetEnvironment(simulator)
import AVFoundation
import HaishinKit
import RTMPHaishinKit
import ScreenCaptureKit
import UIKit
import VideoToolbox

/// 画面の取り込みから RTMP 送信までをまとめて受け持つ。
///
/// 取り込みと送信は別々に管理する。回線が切れても取り込みは止めず、送信だけをつなぎ直す。
@MainActor
final class ScreenBroadcaster: NSObject, ObservableObject {
    enum State: Equatable {
        case idle
        case picking
        case starting
        case connecting
        case live
        case stopping
    }

    @Published private(set) var state: State = .idle
    @Published private(set) var errorMessage: String?
    @Published private(set) var isMicrophoneEnabled = false
    let log = BroadcastLog()

    private var settings: BroadcastSettings?
    private var publishURL: URL?
    private var mixer: MediaMixer?
    private var stream: SCStream?
    private var output: CaptureOutput?
    private var consumers: [Task<Void, Never>] = []
    private var starting: Task<Void, Never>?
    private var publishing: Task<Void, Never>?
    private var monitoring: Task<Void, Never>?

    override init() {
        super.init()
        let center = NotificationCenter.default
        center.addObserver(self, selector: #selector(didEnterBackground),
                           name: UIApplication.didEnterBackgroundNotification, object: nil)
        center.addObserver(self, selector: #selector(willEnterForeground),
                           name: UIApplication.willEnterForegroundNotification, object: nil)
    }

    // MARK: 開始と停止

    func start(_ settings: BroadcastSettings) {
        guard state == .idle else { return }
        errorMessage = nil
        guard let url = settings.publishURL else {
            errorMessage = "サーバーの URL とストリームキーを確認してください。"
            return
        }
        let picker = SCContentSharingPicker.shared
        self.settings = settings
        publishURL = url
        state = .picking

        var configuration = SCContentSharingPickerConfiguration()
        configuration.showsMicrophoneControl = true
        picker.defaultConfiguration = configuration
        picker.add(self)
        picker.isActive = true
        picker.present()
    }

    func stop() {
        guard state != .idle, state != .stopping else { return }
        log.write("停止します")
        state = .stopping
        Task { await tearDown() }
    }

    private func begin(_ filter: SCContentFilter) async {
        guard state == .picking, let settings, let publishURL else { return }
        state = .starting
        do {
            let useMicrophone = filter.isMicrophoneEnabled
            try activateAudioSession(useMicrophone: useMicrophone)

            let mixer = MediaMixer(captureSessionMode: .manual, multiTrackAudioMixingEnabled: true)
            var videoMix = await mixer.videoMixerSettings
            videoMix.mode = .passthrough
            await mixer.setVideoMixerSettings(videoMix)
            await mixer.setAudioMixerSettings(.init(
                sampleRate: 48_000,
                channels: 2,
                mainTrack: useMicrophone ? 1 : 0,
                tracks: [0: .default, 1: .default]
            ))
            await mixer.setMonitoringEnabled(false)

            let output = CaptureOutput()
            let stream = SCStream(filter: filter, configuration: makeCaptureConfiguration(), delegate: self)
            try stream.addStreamOutput(output, type: .screen, sampleHandlerQueue: output.videoQueue)
            try stream.addStreamOutput(output, type: .audio, sampleHandlerQueue: output.audioQueue)
            if useMicrophone {
                try stream.addStreamOutput(output, type: .microphone, sampleHandlerQueue: output.audioQueue)
            }

            self.mixer = mixer
            self.output = output
            self.stream = stream
            isMicrophoneEnabled = useMicrophone
            consumers = makeConsumers(output: output, mixer: mixer)
            await mixer.startRunning()
            try await stream.startCapture()
            guard state == .starting else { return }

            log.write("取り込み開始 (マイク: \(useMicrophone ? "オン" : "オフ"))")
            state = .connecting
            startMonitoring()
            publishing = Task { [weak self] in
                await self?.publishLoop(url: publishURL, settings: settings, mixer: mixer)
            }
        } catch {
            guard state != .stopping else { return }
            fail("取り込みを開始できませんでした: \(error.localizedDescription)")
        }
    }

    private func fail(_ message: String) {
        errorMessage = message
        log.write(message)
        guard state != .idle, state != .stopping else { return }
        state = .stopping
        Task { await tearDown() }
    }

    private func tearDown() async {
        let picker = SCContentSharingPicker.shared
        picker.remove(self)
        picker.isActive = false

        // 準備の途中で止められたときも、始まった取り込みを残さない
        await starting?.value
        starting = nil

        monitoring?.cancel()
        monitoring = nil

        let currentStream = stream
        stream = nil
        try? await currentStream?.stopCapture()

        publishing?.cancel()
        await publishing?.value
        publishing = nil

        output?.finish()
        output = nil
        for consumer in consumers {
            consumer.cancel()
            await consumer.value
        }
        consumers = []

        await mixer?.stopRunning()
        mixer = nil
        settings = nil
        publishURL = nil
        isMicrophoneEnabled = false
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
        state = .idle
    }

    // MARK: 取り込み

    private func activateAudioSession(useMicrophone: Bool) throws {
        let session = AVAudioSession.sharedInstance()
        if useMicrophone {
            try session.setCategory(.playAndRecord, mode: .default,
                                    options: [.mixWithOthers, .defaultToSpeaker, .allowBluetoothHFP])
        } else {
            try session.setCategory(.playback, mode: .default, options: [.mixWithOthers])
        }
        try session.setActive(true)
    }

    private func makeCaptureConfiguration() -> SCStreamConfiguration {
        // 短い辺を 720 に揃え、画面の縦横比のまま取り込む
        let screen = UIScreen.main.nativeBounds.size
        let height = Int((720 * screen.height / screen.width / 2).rounded()) * 2

        let configuration = SCStreamConfiguration()
        configuration.width = 720
        configuration.height = height
        // iOS ではフレーム間隔と画素形式を指定できない。フレームレートは CaptureOutput で抑える
        configuration.capturesAudio = true
        configuration.sampleRate = 48_000
        configuration.channelCount = 2
        return configuration
    }

    private func makeConsumers(output: CaptureOutput, mixer: MediaMixer) -> [Task<Void, Never>] {
        [
            Task.detached(priority: .userInitiated) {
                for await sample in output.video.stream { await mixer.append(sample) }
            },
            Task.detached(priority: .userInitiated) {
                for await sample in output.appAudio.stream { await mixer.append(sample, track: 0) }
            },
            Task.detached(priority: .userInitiated) {
                for await sample in output.microphone.stream { await mixer.append(sample, track: 1) }
            }
        ]
    }

    // MARK: 送信

    /// 停止されるまで、切れるたびに間隔を空けてつなぎ直す。
    private func publishLoop(url: URL, settings: BroadcastSettings, mixer: MediaMixer) async {
        var failures = 0
        while !Task.isCancelled {
            state = .connecting
            do {
                let startedAt = Date()
                try await publishOnce(url: url, settings: settings, mixer: mixer)
                // すぐ切られ続けるときは、つながったものとして数えない
                if Date().timeIntervalSince(startedAt) > 30 { failures = 0 }
                if !Task.isCancelled { log.write("サーバーとの接続が切れました") }
            } catch {
                if !Task.isCancelled { log.write("接続に失敗しました: \(error.localizedDescription)") }
            }
            guard !Task.isCancelled, state != .stopping else { return }
            state = .connecting
            failures += 1
            let delay = min(pow(2, Double(failures - 1)), 15)
            try? await Task.sleep(for: .seconds(delay))
        }
    }

    /// 1 回分の接続。切断されるか停止されると戻る。
    private func publishOnce(url: URL, settings: BroadcastSettings, mixer: MediaMixer) async throws {
        await StreamSessionBuilderFactory.shared.register(RTMPSessionFactory())
        guard let session = try await StreamSessionBuilderFactory.shared.make(url).setMode(.publish).build() else {
            throw URLError(.unsupportedURL)
        }
        await session.setMaxRetryCount(0)
        let rtmp = await session.stream

        try await rtmp.setVideoSettings(makeVideoSettings(settings))
        var audio = await rtmp.audioSettings
        audio.bitRate = BroadcastSettings.audioBitRate
        try await rtmp.setAudioSettings(audio)
        await rtmp.setVideoInputBufferCounts(3)
        await rtmp.setBitRateStrategy(NetworkBitRateStrategy(maximumVideoBitRate: settings.videoBitRate))

        let disconnected = AsyncStream<Void>.makeStream()
        do {
            try await session.connect { disconnected.continuation.finish() }
            await mixer.addOutput(rtmp)
            if !Task.isCancelled {
                state = .live
                log.write("配信サーバーに接続しました")
                // Task が取り消されたときもここを抜ける
                for await _ in disconnected.stream {}
            }
        } catch {
            await mixer.removeOutput(rtmp)
            try? await session.close()
            throw error
        }
        await mixer.removeOutput(rtmp)
        try? await session.close()
    }

    private func makeVideoSettings(_ settings: BroadcastSettings) -> VideoCodecSettings {
        VideoCodecSettings(
            videoSize: settings.orientation.size,
            bitRate: settings.videoBitRate,
            profileLevel: kVTProfileLevel_H264_High_AutoLevel as String,
            scalingMode: .letterbox,
            maxKeyFrameIntervalDuration: BroadcastSettings.keyFrameInterval,
            allowFrameReordering: false,
            isLowLatencyRateControlEnabled: true,
            expectedFrameRate: Double(BroadcastSettings.frameRate)
        )
    }

    // MARK: 裏での動作の確認

    /// 1 秒ごとに動いていることを確かめる。間隔が空いたら、その間アプリが止められていたと分かる。
    private func startMonitoring() {
        monitoring = Task { [weak self] in
            var lastTick = Date()
            var lastReport = Date()
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(1))
                guard !Task.isCancelled, let self else { return }
                let now = Date()
                let gap = now.timeIntervalSince(lastTick)
                if gap > 3 {
                    self.log.write("⚠️ \(Int(gap)) 秒間アプリが止まっていました")
                }
                lastTick = now
                if now.timeIntervalSince(lastReport) >= 60 {
                    let frames = self.output?.takeCapturedFrameCount() ?? 0
                    let status = self.state == .live ? "配信中" : "未接続"
                    self.log.write("\(status) 直近1分の取り込み: \(frames) フレーム")
                    lastReport = now
                }
            }
        }
    }

    @objc private func didEnterBackground() {
        if state != .idle { log.write("裏に回りました") }
    }

    @objc private func willEnterForeground() {
        if state != .idle { log.write("表に戻りました") }
    }
}

extension ScreenBroadcaster: SCContentSharingPickerObserver, SCStreamDelegate {
    nonisolated func contentSharingPicker(_ picker: SCContentSharingPicker, didCancelFor stream: SCStream?) {
        Task { @MainActor in
            guard self.state == .picking else { return }
            self.state = .stopping
            await self.tearDown()
        }
    }

    nonisolated func contentSharingPicker(
        _ picker: SCContentSharingPicker,
        didUpdateWith filter: SCContentFilter,
        for stream: SCStream?
    ) {
        Task { @MainActor in
            guard self.state == .picking else { return }
            self.starting = Task { await self.begin(filter) }
        }
    }

    nonisolated func contentSharingPickerStartDidFailWithError(_ error: Error) {
        Task { @MainActor in self.fail("画面を選択できませんでした: \(error.localizedDescription)") }
    }

    nonisolated func stream(_ stream: SCStream, didStopWithError error: Error) {
        let identifier = ObjectIdentifier(stream)
        let code = (error as NSError).code
        Task { @MainActor in
            guard let current = self.stream, ObjectIdentifier(current) == identifier else { return }
            self.stream = nil
            if code == SCStreamError.Code.userStopped.rawValue {
                self.stop()
            } else {
                self.fail("取り込みが止まりました (\(code)): \(error.localizedDescription)")
            }
        }
    }
}
#endif
