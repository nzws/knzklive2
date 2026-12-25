/// 配信サーバーとのつながり
enum Connection: Equatable {
    case stopped
    case connecting
    case live
}
