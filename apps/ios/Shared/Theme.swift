import SwiftUI

/// Web のダークテーマ (Chakra UI) と同じ色
enum Theme {
    static let background = Color(hex: 0x1A202C)
    static let backgroundDeep = Color(hex: 0x10141D)
    static let surface = Color(hex: 0x2D3748)
    static let border = Color.white.opacity(0.08)
    static let secondary = Color(hex: 0xA0AEC0)
    static let accent = Color(hex: 0x90CDF4)
    static let live = Color(hex: 0xF56565)
    static let warning = Color(hex: 0xFAF089)

    static let radius: CGFloat = 20

    /// 動きの基本。途中で変わっても、その位置から滑らかにつながる
    static let spring = Animation.spring(duration: 0.35, bounce: 0)

    static var backdrop: some View {
        LinearGradient(colors: [background, backgroundDeep], startPoint: .top, endPoint: .bottom)
            .ignoresSafeArea()
    }
}

extension Color {
    init(hex: UInt32) {
        self.init(
            red: Double(hex >> 16 & 0xFF) / 255,
            green: Double(hex >> 8 & 0xFF) / 255,
            blue: Double(hex & 0xFF) / 255
        )
    }
}

/// 触れた瞬間に少し縮んで、押せたことを伝える
struct PressableStyle: ButtonStyle {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .scaleEffect(configuration.isPressed && !reduceMotion ? 0.97 : 1)
            .opacity(configuration.isPressed ? 0.85 : 1)
            .animation(.easeOut(duration: 0.12), value: configuration.isPressed)
    }
}

/// 画面で一番大事な操作に使うボタン
struct PrimaryStyle: ButtonStyle {
    @Environment(\.isEnabled) private var isEnabled

    func makeBody(configuration: Configuration) -> some View {
        PressableStyle().makeBody(configuration: configuration)
            .font(.headline)
            .foregroundStyle(Theme.backgroundDeep)
            .frame(maxWidth: .infinity, minHeight: 54)
            .background(Theme.accent, in: .rect(cornerRadius: 16))
            .opacity(isEnabled ? 1 : 0.4)
    }
}

extension View {
    func card() -> some View {
        background(Theme.surface.opacity(0.6), in: .rect(cornerRadius: Theme.radius))
            .overlay(RoundedRectangle(cornerRadius: Theme.radius).strokeBorder(Theme.border))
    }

    func errorAlert(_ message: Binding<String?>) -> some View {
        alert(
            "エラー",
            isPresented: Binding(
                get: { message.wrappedValue != nil },
                set: { if !$0 { message.wrappedValue = nil } }
            )
        ) {
            Button("OK", role: .cancel) {}
        } message: {
            Text(message.wrappedValue ?? "")
        }
    }
}
