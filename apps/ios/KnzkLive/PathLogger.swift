import Network

/// 途切れたときに原因を調べられるよう、回線の変化を残す
final class PathLogger {
    private let monitor = NWPathMonitor()

    @MainActor
    init(log: BroadcastLog) {
        let kinds: [(NWInterface.InterfaceType, String)] = [
            (.wifi, "Wi-Fi"), (.cellular, "モバイル通信"), (.wiredEthernet, "有線")
        ]
        // 触るのは monitor のキューからだけ
        nonisolated(unsafe) var last: String?
        monitor.pathUpdateHandler = { path in
            let names = kinds.filter { path.usesInterfaceType($0.0) }.map(\.1)
            let kind = names.isEmpty ? "不明" : names.joined(separator: "・")
            let message = path.status == .satisfied ? "回線: \(kind)" : "⚠️ 回線がありません"
            // 種類が同じでも何度も届くので、変わったときだけ残す
            guard message != last else { return }
            last = message
            Task { @MainActor in log.write(message) }
        }
        monitor.start(queue: DispatchQueue(label: "me.knzk.live.network"))
    }

    deinit { monitor.cancel() }
}
