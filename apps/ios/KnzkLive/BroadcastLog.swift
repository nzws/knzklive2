import Foundation
import UIKit

/// 裏に回っている間の動作をあとから確認するための記録。Documents にも書き出す。
@MainActor
final class BroadcastLog: ObservableObject {
    struct Entry: Identifiable {
        let id = UUID()
        let text: String
    }

    @Published private(set) var entries: [Entry] = []
    let fileURL: URL

    private let formatter: DateFormatter = {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.dateFormat = "yyyy-MM-dd HH:mm:ss"
        return formatter
    }()

    init() {
        fileURL = URL.documentsDirectory.appending(path: "broadcast.log")
    }

    func write(_ message: String) {
        let place = UIApplication.shared.applicationState == .background ? "裏" : "表"
        let line = "\(formatter.string(from: Date())) [\(place)] \(message)"
        entries.append(Entry(text: line))
        if entries.count > 500 {
            entries.removeFirst(entries.count - 500)
        }
        append(line + "\n")
    }

    private func append(_ text: String) {
        let data = Data(text.utf8)
        if let handle = try? FileHandle(forWritingTo: fileURL) {
            defer { try? handle.close() }
            _ = try? handle.seekToEnd()
            try? handle.write(contentsOf: data)
        } else {
            try? data.write(to: fileURL)
        }
    }
}
