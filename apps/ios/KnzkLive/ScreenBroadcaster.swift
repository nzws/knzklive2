#if canImport(ScreenCaptureKit) && !targetEnvironment(simulator)
import AVFoundation
import HaishinKit
import RTMPHaishinKit
import ScreenCaptureKit
import UIKit
import UserNotifications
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

    @Published private(set) var state: State = .idle {
        didSet { if state != oldValue { onChange?(connection) } }
    }
    @Published private(set) var errorMessage: String?
    @Published private(set) var isMicrophoneEnabled = false
    let log: BroadcastLog
    var onChange: ((Connection) -> Void)?
    /// 画面が選ばれたあと、取り込みを始める前に呼ぶ。マイクだけの配信をここで止める
    var onPicked: (() async -> Void)?
    var isMicrophoneMuted = false {
        didSet {
            microphoneLevel.isMuted = isMicrophoneMuted
            guard let mixer, isMicrophoneMuted != oldValue else { return }
            let settings = makeAudioSettings()
            Task { await mixer.setAudioMixerSettings(settings) }
        }
    }

    var connection: Connection {
        switch state {
        case .idle: .stopped
        case .live: .live
        case .picking, .starting, .connecting, .stopping: .connecting
        }
    }

    private let microphoneLevel = MicrophoneLevel()
    private var settings: BroadcastSettings?
    private var target: (@MainActor () async throws -> URL)?
    private var mixer: MediaMixer?
    private var stream: SCStream?
    private var output: CaptureOutput?
    private var encoder: VideoEncoder?
    private var consumers: [Task<Void, Never>] = []
    private var starting: Task<Void, Never>?
    private var stopping: Task<Void, Never>?
    private var isSessionActive = false
    private var publishing: Task<Void, Never>?
    private var monitoring: Task<Void, Never>?
    private var pathLogger: PathLogger?

    init(log: BroadcastLog) {
        self.log = log
        super.init()
        NotificationCenter.default.addObserver(
            self, selector: #selector(didRotate), name: UIDevice.orientationDidChangeNotification, object: nil
        )
    }

    // MARK: 開始と停止

    /// - Parameter target: つなぐたびに送信先を取り直す。送信先の期限が切れていてもつなぎ直せる
    func start(_ settings: BroadcastSettings, target: @escaping @MainActor () async throws -> URL) {
        guard state == .idle else { return }
        errorMessage = nil
        self.settings = settings
        self.target = target
        state = .picking
        Task {
            // 裏で配信が終わったことを知らせるため。断られても配信はできる
            _ = try? await UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound])
            guard state == .picking else { return }
            presentPicker()
        }
    }

    private func presentPicker() {
        let picker = SCContentSharingPicker.shared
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
        beginTearDown()
    }

    /// 止める処理が終わるまで待つ
    func waitUntilStopped() async { await stopping?.value }

    private func beginTearDown() {
        state = .stopping
        stopping = Task { await tearDown() }
    }

    private func begin(_ filter: SCContentFilter) async {
        guard state == .picking, let settings, let target else { return }
        state = .starting
        await onPicked?()
        do {
            let useMicrophone = filter.isMicrophoneEnabled
            isMicrophoneEnabled = useMicrophone
            isSessionActive = true
            try activateAudioSession(useMicrophone: useMicrophone)

            let mixer = MediaMixer(captureSessionMode: .manual, multiTrackAudioMixingEnabled: true)
            var videoMix = await mixer.videoMixerSettings
            videoMix.mode = .passthrough
            await mixer.setVideoMixerSettings(videoMix)
            await mixer.setAudioMixerSettings(makeAudioSettings())
            await mixer.setMonitoringEnabled(false)

            let log = self.log
            let onEvent: @Sendable (String) -> Void = { message in
                Task { @MainActor in log.write(message) }
            }
            let output = CaptureOutput(onEvent: onEvent)
            // このあとで失敗しても、向きの通知を tearDown で止められるように先に持っておく
            self.output = output
            UIDevice.current.beginGeneratingDeviceOrientationNotifications()
            output.setDeviceOrientation(UIDevice.current.orientation)
            let encoder = VideoEncoder(
                size: settings.orientation.size,
                bitRate: settings.videoBitRate,
                onEvent: onEvent
            )
            let stream = SCStream(filter: filter, configuration: makeCaptureConfiguration(), delegate: self)
            try stream.addStreamOutput(output, type: .screen, sampleHandlerQueue: output.videoQueue)
            try stream.addStreamOutput(output, type: .audio, sampleHandlerQueue: output.audioQueue)
            if useMicrophone {
                try stream.addStreamOutput(output, type: .microphone, sampleHandlerQueue: output.audioQueue)
            }

            self.mixer = mixer
            // 準備の間にミュートを切り替えていても合わせる
            await mixer.setAudioMixerSettings(makeAudioSettings())
            self.encoder = encoder
            self.stream = stream
            consumers = makeConsumers(output: output, encoder: encoder, mixer: mixer)
            await mixer.startRunning()
            try await stream.startCapture()
            if useMicrophone { output.expectMicrophone() }
            guard state == .starting else { return }

            log.write("取り込み開始 (マイク: \(useMicrophone ? "オン" : "オフ"))")
            state = .connecting
            startMonitoring()
            pathLogger = PathLogger(log: log)
            publishing = Task { [weak self] in
                await self?.publishLoop(target: target, settings: settings, encoder: encoder, mixer: mixer)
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
        // 画面を選ぶ前なら、マイクの配信は続いている
        if state != .picking { notifyEnded(message) }
        beginTearDown()
    }

    /// 他のアプリを使っている間やロック中に配信が終わったことを知らせる
    private func notifyEnded(_ message: String) {
        guard UIApplication.shared.applicationState != .active else { return }
        let content = UNMutableNotificationContent()
        content.title = "⚠️ 配信が止まりました"
        content.body = message
        content.sound = .default
        // 集中モード中でもすぐに出し、ロック画面に残す
        content.interruptionLevel = .timeSensitive
        content.relevanceScore = 1
        UNUserNotificationCenter.current().add(
            UNNotificationRequest(identifier: "broadcast-ended", content: content, trigger: nil)
        )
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
        pathLogger = nil

        let currentStream = stream
        stream = nil
        try? await currentStream?.stopCapture()

        publishing?.cancel()
        await publishing?.value
        publishing = nil

        if output != nil { UIDevice.current.endGeneratingDeviceOrientationNotifications() }
        output?.finish()
        output = nil
        for consumer in consumers {
            consumer.cancel()
            await consumer.value
        }
        consumers = []
        encoder?.invalidate()
        encoder = nil

        await mixer?.stopRunning()
        mixer = nil
        settings = nil
        target = nil
        isMicrophoneEnabled = false
        // 選択をやめただけのときは、マイクの配信が続いているので触らない
        if isSessionActive {
            try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
        }
        isSessionActive = false
        state = .idle
    }

    // MARK: 取り込み

    private func activateAudioSession(useMicrophone: Bool) throws {
        let session = AVAudioSession.sharedInstance()
        if useMicrophone {
            try session.setCategory(
                .playAndRecord, mode: .default,
                options: [.mixWithOthers, .defaultToSpeaker, .allowBluetoothHFP])
        } else {
            try session.setCategory(.playback, mode: .default, options: [.mixWithOthers])
        }
        try session.setActive(true)
    }

    private func makeAudioSettings() -> AudioMixerSettings {
        AudioMixerSettings(
            sampleRate: 48_000,
            channels: 2,
            mainTrack: isMicrophoneEnabled ? 1 : 0,
            // 声とアプリの音が同時に大きくなっても割れにくいように、少し下げて足す
            tracks: [0: .init(volume: 0.8), 1: .init(volume: 0.8, isMuted: isMicrophoneMuted)]
        )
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

    private func makeConsumers(
        output: CaptureOutput,
        encoder: VideoEncoder,
        mixer: MediaMixer
    ) -> [Task<Void, Never>] {
        let level = microphoneLevel
        return [
            Task.detached(priority: .userInitiated) {
                for await sample in output.video.stream { encoder.encode(sample) }
            },
            Task.detached(priority: .userInitiated) {
                await Self.mix(output.appAudio.stream, into: mixer, track: 0, isMuted: { false })
            },
            Task.detached(priority: .userInitiated) {
                await Self.mix(output.microphone.stream, into: mixer, track: 1, isMuted: { level.isMuted })
            }
        ]
    }

    private nonisolated static func mix(
        _ samples: AsyncStream<CMSampleBuffer>,
        into mixer: MediaMixer,
        track: UInt8,
        isMuted: @Sendable () -> Bool
    ) async {
        let interleaver = AudioInterleaver()
        for await sample in samples {
            // ミキサーの消音は形式が変わると外れることがあるので、渡す前にも声を消す
            if isMuted(), let data = sample.dataBuffer {
                CMBlockBufferFillDataBytes(
                    with: 0, blockBuffer: data, offsetIntoDestination: 0, dataLength: CMBlockBufferGetDataLength(data)
                )
            }
            if let audio = interleaver.convert(sample) {
                await mixer.append(audio.buffer, when: audio.time, track: track)
            } else {
                await mixer.append(sample, track: track)
            }
        }
    }

    // MARK: 送信

    /// 停止されるまで、切れるたびに間隔を空けてつなぎ直す。
    private func publishLoop(
        target: @escaping @MainActor () async throws -> URL,
        settings: BroadcastSettings,
        encoder: VideoEncoder,
        mixer: MediaMixer
    ) async {
        var failures = 0
        var lastURL: URL?
        while !Task.isCancelled {
            state = .connecting
            // 送信先を取り直すのも回線が要るので、先に確かめる
            if let lastURL { await waitUntilReachable(lastURL) }
            guard !Task.isCancelled, state != .stopping else { return }
            do {
                let url = try await withoutGettingStuck(target)
                try Task.checkCancellation()
                lastURL = url
                let startedAt = Date()
                try await publishOnce(url: url, settings: settings, encoder: encoder, mixer: mixer)
                // すぐ切られ続けるときは、つながったものとして数えない
                if Date().timeIntervalSince(startedAt) > 30 { failures = 0 }
                if !Task.isCancelled { log.write("サーバーとの接続が切れました") }
            } catch {
                if !Task.isCancelled { logConnectionFailure(error, failures: failures) }
            }
            guard !Task.isCancelled, state != .stopping else { return }
            state = .connecting
            failures += 1
            try? await Task.sleep(for: reconnectDelay(failures: failures))
        }
    }

    /// 初回はローカルネットワークの許可を待つ間にも失敗するので、続くまでは失敗と表示しない。
    private func logConnectionFailure(_ error: Error, failures: Int) {
        var reason = error.localizedDescription
        if let error = error as? RTMPConnection.Error {
            // localizedDescription では原因が分からない
            reason = String(describing: error)
        }
        let message = failures < 3 ? "接続し直しています" : "接続に失敗しました"
        log.write("\(message): \(reason)")
    }

    /// 1 回分の接続。切断されるか停止されると戻る。
    private func publishOnce(
        url: URL,
        settings: BroadcastSettings,
        encoder: VideoEncoder,
        mixer: MediaMixer
    ) async throws {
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
        let disconnected = AsyncStream<Void>.makeStream()
        let log = self.log
        await rtmp.setBitRateStrategy(
            NetworkBitRateStrategy(
                maximumVideoBitRate: settings.videoBitRate,
                onBitRate: { encoder.setBitRate($0) },
                onStalled: {
                    Task { @MainActor in log.write("⚠️ 送信が進まないのでつなぎ直します") }
                    disconnected.continuation.finish()
                }
            ))

        do {
            try await connect(session) { disconnected.continuation.finish() }
            // 圧縮は自前で行い、圧縮済みの映像を直接渡す。音声だけ mixer を通す
            let video = encoder.attach()
            let sending = Task.detached(priority: .userInitiated) {
                var hasStarted = false
                for await sample in video {
                    await rtmp.append(sample)
                    guard !hasStarted else { continue }
                    hasStarted = true
                    // 映像と音声は、それぞれ最初に渡したものが時刻 0 になる。ずれないように、映像が出てから音声を始める
                    await mixer.addOutput(rtmp)
                }
            }
            if !Task.isCancelled {
                state = .live
                log.write("配信サーバーに接続しました")
                // Task が取り消されたときもここを抜ける
                for await _ in disconnected.stream {}
            }
            encoder.detach()
            await sending.value
        } catch {
            await mixer.removeOutput(rtmp)
            await closeWithoutWaiting(session)
            throw error
        }
        await mixer.removeOutput(rtmp)
        await closeWithoutWaiting(session)
    }

    /// 圧縮は VideoEncoder が行う。ここの値は配信サーバーへ伝える情報にだけ使われる。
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
            var captured = 0
            var video = VideoEncoder.Statistics()
            var stalledSeconds = 0
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(1))
                guard !Task.isCancelled, let self else { return }
                let now = Date()
                let gap = now.timeIntervalSince(lastTick)
                if gap > 3 {
                    self.log.write("⚠️ \(Int(gap)) 秒間アプリが止まっていました")
                }
                lastTick = now

                let statistics = self.encoder?.takeStatistics() ?? .init()
                captured += self.output?.takeCapturedFrameCount() ?? 0
                video.encoded += statistics.encoded
                video.dropped += statistics.dropped
                video.failed += statistics.failed
                if self.state == .live, statistics.encoded == 0 {
                    stalledSeconds += 1
                    if stalledSeconds == 3 { self.log.write("⚠️ 映像を送れていません") }
                } else {
                    if stalledSeconds >= 3, self.state == .live {
                        self.log.write("映像の送信が戻りました (\(stalledSeconds) 秒ぶり)")
                    }
                    stalledSeconds = 0
                }

                if now.timeIntervalSince(lastReport) >= 60 {
                    let status = self.state == .live ? "配信中" : "未接続"
                    self.log.write(
                        "\(status) 直近1分: 取り込み \(captured) / 圧縮 \(video.encoded)"
                            + " / 見送り \(video.dropped) / 失敗 \(video.failed)"
                    )
                    if let output = self.output { self.log.write("音 直近1分: \(output.takeAudioSummary())") }
                    captured = 0
                    video = .init()
                    lastReport = now
                }
            }
        }
    }

    @objc private func didRotate() {
        output?.setDeviceOrientation(UIDevice.current.orientation)
    }
}

extension ScreenBroadcaster: SCContentSharingPickerObserver, SCStreamDelegate {
    nonisolated func contentSharingPicker(_ picker: SCContentSharingPicker, didCancelFor stream: SCStream?) {
        Task { @MainActor in
            guard self.state == .picking else { return }
            self.beginTearDown()
        }
    }

    nonisolated func contentSharingPicker(
        _ picker: SCContentSharingPicker,
        didUpdateWith filter: SCContentFilter,
        for stream: SCStream?
    ) {
        Task { @MainActor in
            guard self.state == .picking, self.starting == nil else { return }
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
                // ロックしたときも、iOS の画面から止めたときも、同じ番号で届く
                self.fail("画面がロックされたか、iOS の画面から停止されました。")
            } else {
                self.fail("取り込みが止まりました (\(code)): \(error.localizedDescription)")
            }
        }
    }
}
#endif
