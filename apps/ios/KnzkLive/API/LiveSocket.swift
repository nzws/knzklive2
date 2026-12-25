import Foundation

/// コメントと配信情報の変化を受け取る WebSocket
enum LiveSocket {
    private struct Message: Decodable {
        let type: String?
        let error: String?
    }
    private struct Payload<Value: Decodable>: Decodable { let data: Value }
    private struct Target: Decodable { let id: Int }

    /// 応答がない接続に気付くための間隔
    private static let pingInterval = Duration.seconds(20)

    static func events(_ url: URL) -> AsyncThrowingStream<LiveEvent, Error> {
        AsyncThrowingStream { continuation in
            let socket = URLSession.shared.webSocketTask(with: url)
            socket.resume()
            let receiving = Task {
                do {
                    var isFirst = true
                    while !Task.isCancelled {
                        let message = try await socket.receive()
                        if isFirst {
                            isFirst = false
                            continuation.yield(.connected)
                        }
                        guard case .string(let text) = message, text != "pong" else { continue }
                        if let event = try decode(Data(text.utf8)) { continuation.yield(event) }
                    }
                    continuation.finish()
                } catch {
                    continuation.finish(throwing: error)
                }
            }
            let pinging = Task {
                while !Task.isCancelled {
                    try? await Task.sleep(for: pingInterval)
                    socket.sendPing { error in
                        if error != nil { socket.cancel(with: .goingAway, reason: nil) }
                    }
                }
            }
            continuation.onTermination = { _ in
                receiving.cancel()
                pinging.cancel()
                socket.cancel(with: .goingAway, reason: nil)
            }
        }
    }

    private static func decode(_ data: Data) throws -> LiveEvent? {
        let message = try JSON.decoder.decode(Message.self, from: data)
        if let error = message.error {
            throw ServiceError(code: error, message: "コメントを受け取れません (\(error))")
        }
        switch message.type {
        case "comment:created":
            return .created(try JSON.decoder.decode(Payload<[Comment]>.self, from: data).data)
        case "comment:deleted":
            return .deleted(try JSON.decoder.decode(Payload<Target>.self, from: data).data.id)
        case "comment:hidden":
            return .hidden(try JSON.decoder.decode(Payload<Target>.self, from: data).data.id)
        case "live:update":
            return .updated(try JSON.decoder.decode(Payload<Live>.self, from: data).data)
        default:
            return nil
        }
    }
}
