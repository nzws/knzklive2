import CoreGraphics
import Foundation

/// 配信映像の向き。端末の向きと違うときは黒帯を付けて収める。
enum OutputOrientation: String, CaseIterable, Identifiable {
    case landscape
    case portrait

    var id: Self { self }

    var label: String {
        switch self {
        case .landscape: "横 (1280×720)"
        case .portrait: "縦 (720×1280)"
        }
    }

    var size: CGSize {
        switch self {
        case .landscape: CGSize(width: 1280, height: 720)
        case .portrait: CGSize(width: 720, height: 1280)
        }
    }
}

struct BroadcastSettings {
    static let frameRate = 30
    /// Web の配信者パネルで推奨している値と揃える
    static let keyFrameInterval: Int32 = 1
    static let audioBitRate = 128_000

    var serverURL: String
    var streamKey: String
    var orientation: OutputOrientation
    var videoBitRate: Int

    /// `rtmps://host:1936/live` とストリームキーをつないだ送信先。
    var publishURL: URL? {
        let server = serverURL.trimmingCharacters(in: .whitespacesAndNewlines)
            .trimmingCharacters(in: CharacterSet(charactersIn: "/"))
        let key = streamKey.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !key.isEmpty,
              let url = URL(string: "\(server)/\(key)"),
              let scheme = url.scheme, ["rtmp", "rtmps"].contains(scheme),
              url.host() != nil else { return nil }
        return url
    }
}
