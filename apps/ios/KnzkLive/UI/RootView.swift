import SwiftUI

struct RootView: View {
    @Environment(AccountStore.self) private var store

    var body: some View {
        ZStack {
            Theme.backdrop
            if let service = store.service {
                HomeView(service: service)
                    .id(ObjectIdentifier(service))
                    .transition(.opacity)
            } else {
                SignInView()
                    .transition(.opacity)
            }
        }
        .animation(Theme.spring, value: store.service == nil)
    }
}
