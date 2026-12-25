import UIKit

/// 隠し機能。アイコンをいつものロゴとキャラクターで入れ替える
@MainActor
func switchHiddenIcon() async throws {
    let application = UIApplication.shared
    guard application.supportsAlternateIcons else { return }
    try await application.setAlternateIconName(application.alternateIconName == nil ? "AppIconCharacter" : nil)
}
