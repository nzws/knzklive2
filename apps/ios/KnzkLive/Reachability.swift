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
