import Foundation
import Network

/// 配信サーバーに届くようになるまで待つ。
///
/// HaishinKit の接続は、届かないと 15 秒待ってから失敗する。その間に回線が戻っても気づくのが遅れるので、
/// つなぎ直す前に、短い間隔で TCP の接続だけを試す。
/// - Returns: 届いたら true。取り消されたか、limit を過ぎたら false
@discardableResult
nonisolated func waitUntilReachable(_ url: URL, limit: Duration = .seconds(60)) async -> Bool {
    guard let host = url.host() else { return false }
    let port = url.port ?? (url.scheme == "rtmps" ? 443 : 1935)
    guard let port = UInt16(exactly: port).flatMap(NWEndpoint.Port.init(rawValue:)) else { return false }
    let deadline = ContinuousClock.now + limit
    while !Task.isCancelled, ContinuousClock.now < deadline {
        if await canConnect(to: .hostPort(host: .init(host), port: port), within: .seconds(2)) { return true }
        try? await Task.sleep(for: .milliseconds(500))
    }
    return false
}

/// つなぎ直すまでの間隔。1 回目はすぐに試し、失敗が続くほど空ける
nonisolated func reconnectDelay(failures: Int) -> Duration {
    failures <= 1 ? .milliseconds(200) : .seconds(min(pow(2, Double(failures - 1)), 15))
}

private nonisolated func canConnect(to endpoint: NWEndpoint, within limit: Duration) async -> Bool {
    let connection = NWConnection(to: endpoint, using: .tcp)
    let (results, continuation) = AsyncStream<Bool>.makeStream()
    connection.stateUpdateHandler = { state in
        switch state {
        case .ready: continuation.yield(true)
        case .waiting, .failed, .cancelled: continuation.yield(false)
        default: break
        }
    }
    connection.start(queue: DispatchQueue(label: "me.knzk.live.reachability"))
    let timeout = Task {
        try? await Task.sleep(for: limit)
        continuation.yield(false)
    }
    defer {
        timeout.cancel()
        connection.stateUpdateHandler = nil
        connection.cancel()
    }
    // 取り消されたときは nil で抜ける
    return await results.first { _ in true } ?? false
}

/// 配信サーバーは、配信がないと自動で止まり、アクセスがあると起きる。
/// 起きる途中でつなぐと最初の接続が失敗するので、始める前に起こして、準備ができるまで待つ。
nonisolated enum PushServer {
    private static let hostKey = "pushHost"

    /// 前回と同じサーバーを使うことが多いので、送信先が決まる前から起こしておく
    static func wakeLastUsed() async {
        guard let host = UserDefaults.standard.string(forKey: hostKey) else { return }
        await wake(host, limit: .seconds(10))
    }

    /// 起きなくても、limit を過ぎたら先へ進む。つなぎ直しは呼び出し側で行う
    static func waitUntilAwake(_ url: URL, limit: Duration = .seconds(10)) async {
        // rtmp は手元のサーバーで、止まることがない
        guard url.scheme == "rtmps", let host = url.host() else { return }
        UserDefaults.standard.set(host, forKey: hostKey)
        await wake(host, limit: limit)
    }

    private static func wake(_ host: String, limit: Duration) async {
        guard let url = URL(string: "https://\(host)/api/externals/") else { return }
        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 5)
        request.httpMethod = "GET"
        let deadline = ContinuousClock.now + limit
        while !Task.isCancelled, ContinuousClock.now < deadline {
            // 配信を受け付ける処理が動いていれば 404、まだなら 502 などが返る
            if let (_, response) = try? await URLSession.shared.data(for: request),
                let status = (response as? HTTPURLResponse)?.statusCode, status < 500
            {
                return
            }
            try? await Task.sleep(for: .milliseconds(300))
        }
    }
}
