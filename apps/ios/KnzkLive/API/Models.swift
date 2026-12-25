import Foundation

// 形は packages/api-types に合わせる

enum LivePrivacy: String, Codable {
    case everyone = "Public"
    case signedIn = "Private"
    case hidden = "Hidden"
}

struct RemoteImage: Decodable, Equatable {
    let id: Int
    let publicUrl: String

    var url: URL? { URL(string: publicUrl) }
}

struct Tenant: Decodable, Identifiable, Hashable {
    let id: Int
    let slug: String
    let displayName: String?

    var name: String { displayName ?? slug }
}

struct Live: Decodable, Identifiable, Equatable {
    let id: Int
    let userId: Int
    var startedAt: Date?
    var endedAt: Date?
    var title: String
    var description: String?
    var sensitive: Bool
    var privacy: LivePrivacy
    var hashtag: String?
    var watchingSumCount: Int?
    var isPushing: Bool
    let publicUrl: String
    let tenant: Tenant
    var thumbnail: RemoteImage?
    /// 自分の配信を一覧で取ったときだけ付く
    var config: Config?

    struct Config: Decodable, Equatable {
        var preferThumbnailType: String
        var isRequiredFollowing: Bool
        var isRequiredFollower: Bool
    }

    /// 自分で選んだサムネイル。自動で作られたものは含めない
    var customThumbnail: RemoteImage? {
        config?.preferThumbnailType == "custom" ? thumbnail : nil
    }
}

struct TenantEntry: Decodable {
    let tenant: Tenant
    let recentLive: Live?
}

struct User: Decodable, Identifiable, Equatable {
    let id: Int
    let account: String
    let displayName: String?
    let avatarUrl: String?
    let url: String

    var name: String {
        guard let displayName, !displayName.isEmpty else { return account }
        return displayName
    }

    var domain: String? {
        account.split(separator: "@").last.map(String.init)
    }
}

struct Comment: Decodable, Identifiable, Equatable {
    let id: Int
    let userId: Int
    let createdAt: Date
    let content: String
    var isHidden: Bool
}

struct ViewerCount: Decodable, Equatable {
    let current: Int
    let sum: Int
}

struct PublishTarget: Equatable {
    let serverURL: String
    let streamKey: String
}

struct NewLive: Encodable {
    struct Config: Encodable {
        var preferThumbnailType: String
        var isRequiredFollowing: Bool
        var isRequiredFollower: Bool
    }

    var tenantId: Int
    var title: String
    var description: String
    var privacy: LivePrivacy
    var sensitive: Bool
    /// サーバーは空の文字列を「なし」として扱う
    var hashtag: String
    var isRecording = false
    var config: Config
    var customThumbnailId: Int?
}

/// 変えない項目は nil にする
struct LivePatch: Encodable {
    struct Config: Encodable {
        var preferThumbnailType: String
    }

    var title: String?
    var description: String?
    var sensitive: Bool?
    var config: Config?
    var customThumbnailId: Int?
}

enum LiveAction: String {
    case publish
    case end
}

enum AutoModType: String {
    case account = "Account"
    case domain = "Domain"
}

enum LiveEvent {
    case connected
    case created([Comment])
    case deleted(Int)
    case hidden(Int)
    case updated(Live)
}

enum PostVisibility {
    case everyone
    /// 公開の一覧には流さない
    case home
}

struct ServiceError: LocalizedError {
    var code: String?
    var message: String

    var errorDescription: String? { message }
}

/// サーバーが受け付ける入力。入力の途中で書き換えると日本語の変換が乱れるので、直さずに伝える
enum InputRule {
    case title
    case description
    case hashtag

    private var maximumLength: Int { self == .description ? 1000 : 100 }

    /// 問題がなければ nil
    func problem(in text: String) -> String? {
        // サーバーは Unicode のコードポイントで数える
        let excess = text.unicodeScalars.count - maximumLength
        if excess > 0 { return "\(maximumLength) 文字までです。あと \(excess) 文字減らしてください" }
        let allowed = CharacterSet.alphanumerics.union(CharacterSet(charactersIn: "_・"))
        if self == .hashtag, !text.unicodeScalars.allSatisfy(allowed.contains) {
            return "空白や記号は使えません。使えるのは文字、数字、_、・だけです"
        }
        return nil
    }
}
