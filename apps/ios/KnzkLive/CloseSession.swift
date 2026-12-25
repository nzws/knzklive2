import Foundation
import HaishinKit

/// 配信をやめることをサーバーへ伝え、接続の後片付けは裏に任せる。
///
/// `close()` は返事を最長 3 秒待つので、そのまま待つと、マイクと画面を切り替えるたびに配信が途切れる。
/// 少しだけ待つのは、同じ送信先への次の接続より先に、やめる合図を届けるため。
func closeWithoutWaiting(_ session: any StreamSession) async {
    Task { try? await session.close() }
    // 呼び出し元が取り消されていても待てるように、別の Task で待つ
    await Task { try? await Task.sleep(for: .milliseconds(200)) }.value
}

/// 取り消されるか、limit を過ぎたら、work が終わるのを待たずに抜ける。
///
/// HaishinKit の接続は取り消しに応じない。返事が途絶えると、配信の停止まで終わらなくなる。
func withoutGettingStuck<Value: Sendable>(
    limit: Duration = .seconds(20),
    _ work: @escaping @MainActor () async throws -> Value
) async throws -> Value {
    let (results, continuation) = AsyncStream<Result<Value, any Error>>.makeStream()
    let working = Task {
        do {
            continuation.yield(.success(try await work()))
        } catch {
            continuation.yield(.failure(error))
        }
    }
    let timeout = Task {
        try await Task.sleep(for: limit)
        continuation.yield(.failure(URLError(.timedOut)))
    }
    defer {
        working.cancel()
        timeout.cancel()
    }
    for await result in results { return try result.get() }
    throw CancellationError()
}

/// 待つのをやめたあとで接続できたときは、すぐに閉じる
func connect(_ session: any StreamSession, onDisconnected: @escaping @Sendable () -> Void) async throws {
    try await withoutGettingStuck {
        try await session.connect { onDisconnected() }
        if Task.isCancelled { try? await session.close() }
    }
}
