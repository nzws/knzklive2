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

extension String {
    /// サーバーと同じ数え方 (Unicode のコードポイント) で切り詰める。絵文字の途中では切らない
    func limited(to maximum: Int) -> String {
        var count = 0
        return String(prefix {
            count += $0.unicodeScalars.count
            return count <= maximum
        })
    }

    /// ハッシュタグに使える文字だけを残す
    var hashtagOnly: String {
        let allowed = CharacterSet.alphanumerics.union(CharacterSet(charactersIn: "_・"))
        var kept = String.UnicodeScalarView()
        for scalar in unicodeScalars where allowed.contains(scalar) { kept.append(scalar) }
        return String(kept)
    }
}

/// サーバーが受け付ける長さ
enum Limit {
    static let title = 100
    static let description = 1000
    static let hashtag = 100
    static let comment = 100
}
