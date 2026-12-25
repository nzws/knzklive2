import AVFoundation
import HaishinKit
import Observation
import RTMPHaishinKit
import UIKit

/// マイクの音だけを RTMP で送る。
///
/// 映像がないので、画面をロックしても iOS の「オーディオ」のバックグラウンド動作で続けられる。
@MainActor
@Observable
final class MicBroadcaster {
    private(set) var connection = Connection.stopped {
        didSet { if connection != oldValue { onChange?(connection) } }
    }
    private(set) var isInterrupted = false
    var isMuted = false {
        didSet { level.isMuted = isMuted }
    }

    @ObservationIgnored let level = MicrophoneLevel()
    @ObservationIgnored var onChange: ((Connection) -> Void)?
    @ObservationIgnored private let log: BroadcastLog
    @ObservationIgnored private var capture: MicrophoneCapture?
    @ObservationIgnored private var mixer: MediaMixer?
    @ObservationIgnored private var tasks: [Task<Void, Never>] = []
    @ObservationIgnored private var pathLogger: PathLogger?
    /// 許可を待つ間などに止められたら、続きを始めないための番号
    @ObservationIgnored private var generation = 0
    @ObservationIgnored private var silences: AsyncStream<Double>.Continuation?
    /// マイクが使えない間、無音を送り続ける
    @ObservationIgnored private var filling: Task<Void, Never>?
    /// 割り込みが終わったのに、マイクを戻せていない
    @ObservationIgnored private var needsRestart = false

    init(log: BroadcastLog) { self.log = log }

    /// - Parameter target: つなぐたびに送信先を取り直す。送信先の期限が切れていてもつなぎ直せる
    func start(target: @escaping @MainActor () async throws -> URL) async throws {
        guard connection == .stopped else { return }
        connection = .connecting
        generation += 1
        let current = generation
        let isAllowed = await AVAudioApplication.requestRecordPermission()
        guard current == generation else { return }
        guard isAllowed else {
            connection = .stopped
            throw ServiceError(message: "マイクが許可されていません。「設定」アプリの Streamers でオンにしてください。")
        }
        let capture = MicrophoneCapture()
        do {
            try Self.activateSession()
            try capture.start()
        } catch {
            try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
            connection = .stopped
            throw error
        }
        self.capture = capture

        let mixer = MediaMixer(captureSessionMode: .manual)
        await mixer.setAudioMixerSettings(.init(sampleRate: MicrophoneCapture.sampleRate, channels: 1))
        await mixer.startRunning()
        guard current == generation else {
            await mixer.stopRunning()
            return
        }
        self.mixer = mixer
        pathLogger = PathLogger(log: log)
        log.write("マイクの取り込み開始")

        let (silences, continuation) = AsyncStream<Double>.makeStream()
        self.silences = continuation
        let level = self.level
        tasks = [
            Task.detached(priority: .userInitiated) {
                await Self.feed(capture.chunks, silences: silences, level: level, into: mixer)
            },
            Task { [weak self] in await self?.publishLoop(target: target, mixer: mixer) },
            Task { [weak self] in await self?.watchInterruptions() },
            Task { [weak self] in await self?.watchRoutes() },
            Task { [weak self] in await self?.report() }
        ]
    }

    func stop() async {
        generation += 1
        guard capture != nil else {
            // 停止の途中なら、先に呼ばれたほうが最後に変える
            if mixer == nil { connection = .stopped }
            return
        }
        log.write("マイクの配信を停止します")
        capture?.finish()
        capture = nil
        stopFilling()
        silences?.finish()
        silences = nil
        let running = tasks
        tasks = []
        running.forEach { $0.cancel() }
        for task in running { await task.value }
        await mixer?.stopRunning()
        mixer = nil
        pathLogger = nil
        isInterrupted = false
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
        connection = .stopped
    }

    // MARK: 音

    private static func activateSession() throws {
        let session = AVAudioSession.sharedInstance()
        try session.setCategory(
            .playAndRecord, mode: .default, options: [.mixWithOthers, .defaultToSpeaker, .allowBluetoothHFP]
        )
        try session.setPreferredSampleRate(MicrophoneCapture.sampleRate)
        try session.setPreferredIOBufferDuration(0.02)
        try session.setActive(true)
    }

    private enum Input {
        case chunk(MicrophoneCapture.Chunk)
        case silence(Double)
    }

    /// マイクの音と無音を 1 本にまとめて、順番に渡す
    private nonisolated static func feed(
        _ chunks: AsyncStream<MicrophoneCapture.Chunk>,
        silences: AsyncStream<Double>,
        level: MicrophoneLevel,
        into mixer: MediaMixer
    ) async {
        let (inputs, continuation) = AsyncStream<Input>.makeStream(bufferingPolicy: .bufferingNewest(100))
        let sources = [
            Task {
                for await chunk in chunks { continuation.yield(.chunk(chunk)) }; continuation.finish()
            },
            Task { for await seconds in silences { continuation.yield(.silence(seconds)) } }
        ]
        let processor = MicrophoneProcessor(level: level)
        for await input in inputs {
            let output =
                switch input {
                case .chunk(let chunk): processor.process(chunk)
                case .silence(let seconds): processor.silence(seconds: seconds)
                }
            if let output { await mixer.append(output.buffer, when: output.time) }
        }
        sources.forEach { $0.cancel() }
    }

    /// 電話などで使えなくなっている間は無音を送り、終わったらマイクを戻す
    private func watchInterruptions() async {
        for await notification in NotificationCenter.default.notifications(
            named: AVAudioSession.interruptionNotification
        ) {
            guard let value = notification.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt,
                let type = AVAudioSession.InterruptionType(rawValue: value)
            else { continue }
            switch type {
            case .began:
                isInterrupted = true
                log.write("⚠️ 電話などでマイクが止まりました")
                needsRestart = false
                startFilling()
            case .ended:
                restartCapture(reason: "割り込みが終わりました")
            @unknown default: break
            }
        }
    }

    /// イヤホンの抜き差しなどで入力の形式が変わったら、マイクを作り直す
    private func watchRoutes() async {
        for await _ in NotificationCenter.default.notifications(named: .AVAudioEngineConfigurationChange) {
            guard !isInterrupted, capture?.isRunning == false else { continue }
            restartCapture(reason: "マイクが切り替わりました")
        }
    }

    private func startFilling() {
        guard filling == nil else { return }
        filling = Task {
            var count = 0
            while !Task.isCancelled {
                silences?.yield(0.1)
                try? await Task.sleep(for: .milliseconds(100))
                count += 1
                // 2 秒ごとに試す
                if needsRestart, !Task.isCancelled, count.isMultiple(of: 20) { restartCapture(reason: "もう一度試しました") }
            }
        }
    }

    private func stopFilling() {
        filling?.cancel()
        filling = nil
        needsRestart = false
    }

    private func restartCapture(reason: String) {
        guard capture != nil else { return }
        do {
            try Self.activateSession()
            try capture?.start()
            isInterrupted = false
            stopFilling()
            log.write("\(reason)。取り込みを再開しました")
        } catch {
            isInterrupted = true
            if !needsRestart { log.write("⚠️ \(reason)が、マイクを再開できません: \(error.localizedDescription)") }
            needsRestart = true
            startFilling()
        }
    }

    /// 画面に戻ったときに、止まったままのマイクを戻す
    func resumeIfNeeded() {
        guard capture != nil, capture?.isRunning == false else { return }
        restartCapture(reason: "アプリに戻りました")
    }

    // MARK: 送信

    private func publishLoop(target: @escaping @MainActor () async throws -> URL, mixer: MediaMixer) async {
        var failures = 0
        var lastURL: URL?
        while !Task.isCancelled {
            connection = .connecting
            // 送信先を取り直すのも回線が要るので、先に確かめる
            if let lastURL { await waitUntilReachable(lastURL) }
            guard !Task.isCancelled else { return }
            let startedAt = Date()
            do {
                let url = try await withoutGettingStuck(target)
                if lastURL == nil {
                    let ready = await ContinuousClock().measure { await PushServer.waitUntilAwake(url) }
                    try Task.checkCancellation()
                    log.write("配信サーバーの準備を確かめました (\(ready.formatted(.units(allowed: [.milliseconds]))))")
                }
                lastURL = url
                try await publishOnce(url: url, mixer: mixer)
                if !Task.isCancelled { log.write("サーバーとの接続が切れました") }
            } catch {
                let reason =
                    (error as? RTMPConnection.Error).map(String.init(describing:)) ?? error.localizedDescription
                if !Task.isCancelled { log.write("接続し直しています: \(reason)") }
            }
            guard !Task.isCancelled else { return }
            connection = .connecting
            failures = Date().timeIntervalSince(startedAt) > 30 ? 1 : failures + 1
            try? await Task.sleep(for: reconnectDelay(failures: failures))
        }
    }

    private func publishOnce(url: URL, mixer: MediaMixer) async throws {
        await StreamSessionBuilderFactory.shared.register(RTMPSessionFactory())
        guard let session = try await StreamSessionBuilderFactory.shared.make(url).setMode(.publish).build() else {
            throw URLError(.unsupportedURL)
        }
        await session.setMaxRetryCount(0)
        let rtmp = await session.stream
        var audio = await rtmp.audioSettings
        audio.bitRate = BroadcastSettings.audioBitRate
        try await rtmp.setAudioSettings(audio)

        let disconnected = AsyncStream<Void>.makeStream()
        let log = self.log
        await rtmp.setBitRateStrategy(
            NetworkBitRateStrategy(onStalled: {
                Task { @MainActor in log.write("⚠️ 送信が進まないのでつなぎ直します") }
                disconnected.continuation.finish()
            }))
        // 接続前から渡しておくと、サーバーへ伝える情報に音の形式が入る
        await mixer.addOutput(rtmp)
        do {
            try await connect(session) { disconnected.continuation.finish() }
            if !Task.isCancelled {
                connection = .live
                log.write("配信サーバーに接続しました")
                for await _ in disconnected.stream {}
            }
        } catch {
            await mixer.removeOutput(rtmp)
            await closeWithoutWaiting(session)
            throw error
        }
        await mixer.removeOutput(rtmp)
        await closeWithoutWaiting(session)
    }

    // MARK: 記録

    private func report() async {
        var lastTick = Date()
        var lastReport = Date()
        while !Task.isCancelled {
            try? await Task.sleep(for: .seconds(1))
            guard !Task.isCancelled else { return }
            let now = Date()
            let gap = now.timeIntervalSince(lastTick)
            if gap > 3 { log.write("⚠️ \(Int(gap)) 秒間アプリが止まっていました") }
            lastTick = now
            if now.timeIntervalSince(lastReport) >= 60 {
                log.write("\(connection == .live ? "配信中" : "未接続") 直近1分: \(level.takeSummary())")
                lastReport = now
            }
        }
    }
}
