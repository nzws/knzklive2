import SwiftUI

@main
struct KnzkLiveApp: App {
    @State private var store = AccountStore()

    var body: some Scene {
        WindowGroup {
            RootView()
                .environment(store)
                .tint(Theme.accent)
                .preferredColorScheme(.dark)
        }
    }
}
