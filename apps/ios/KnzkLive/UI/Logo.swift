import SwiftUI

/// ゆっくり色が流れるロゴ
struct Logo: View {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    private static let colors: [Color] = [
        Color(hex: 0x63B3ED), Color(hex: 0x90CDF4), Color(hex: 0xB794F4),
        Color(hex: 0x4FD1C5), Color(hex: 0xEBF8FF), Color(hex: 0xF687B3),
        Color(hex: 0x4299E1), Color(hex: 0x7F9CF5), Color(hex: 0x90CDF4)
    ]

    var body: some View {
        // 形で切り抜いて、色だけを動かす
        shape
            .opacity(0)
            .overlay {
                TimelineView(.animation(minimumInterval: 1 / 30, paused: reduceMotion)) { context in
                    gradient(at: reduceMotion ? 0 : context.date.timeIntervalSinceReferenceDate)
                }
                .mask { shape }
            }
            .accessibilityElement()
            .accessibilityLabel("KNZK")
    }

    // TODO: 正式なロゴの画像に差し替える
    private var shape: some View {
        Text("KNZK")
            .font(.system(size: 84, weight: .black, design: .rounded))
            .kerning(-2)
            .fixedSize()
    }

    private func gradient(at time: TimeInterval) -> some View {
        // 周期をずらして、同じ動きの繰り返しに見えないようにする
        func wave(_ speed: Double, _ phase: Double, _ size: Double) -> Float {
            Float(0.5 + sin(time * speed + phase) * size)
        }
        return MeshGradient(
            width: 3, height: 3,
            points: [
                [0, 0], [wave(0.5, 0, 0.3), 0], [1, 0],
                [0, wave(0.7, 1, 0.3)], [wave(0.6, 2, 0.35), wave(0.45, 3, 0.35)], [1, wave(0.55, 4, 0.3)],
                [0, 1], [wave(0.65, 5, 0.3), 1], [1, 1]
            ],
            colors: Self.colors
        )
    }
}
