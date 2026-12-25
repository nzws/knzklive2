import SwiftUI

/// KNZK のロゴ。1 文字ずつ現れたあと、色がゆっくり流れ続ける。
struct Logo: View {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var isShown = false

    /// 元のロゴと同じ、左下の紫から右上の緑へのグラデーション
    private static let colors: [Color] = [
        Color(hex: 0x4294B5), Color(hex: 0x1AA8AD), Color(hex: 0x00C9A7),
        Color(hex: 0x647AAB), Color(hex: 0x4294B5), Color(hex: 0x1AA8AD),
        Color(hex: 0x845EC2), Color(hex: 0x6875BC), Color(hex: 0x4294B5)
    ]

    var body: some View {
        TimelineView(.animation(minimumInterval: 1 / 30, paused: reduceMotion)) { context in
            let time = reduceMotion ? 0 : context.date.timeIntervalSinceReferenceDate
            gradient(at: time).overlay { sheen(at: time) }
        }
        .mask {
            ZStack {
                ForEach(LogoLetter.all.indices, id: \.self) { index in
                    LogoLetter.all[index]
                        .opacity(isShown ? 1 : 0)
                        .offset(y: isShown || reduceMotion ? 0 : 16)
                        .animation(
                            .spring(duration: 0.7, bounce: 0).delay(reduceMotion ? 0 : 0.15 + Double(index) * 0.08),
                            value: isShown
                        )
                }
            }
        }
        .aspectRatio(LogoLetter.size, contentMode: .fit)
        .onAppear { isShown = true }
        .accessibilityElement()
        .accessibilityLabel("KNZK")
    }

    private func gradient(at time: TimeInterval) -> some View {
        // 周期をずらして、同じ動きの繰り返しに見えないようにする。大きく動かすと格子が折り返し、色の境目が線に見える
        func wave(_ speed: Double, _ phase: Double) -> Float { Float(0.5 + sin(time * speed + phase) * 0.17) }
        return MeshGradient(
            width: 3, height: 3,
            points: [
                [0, 0], [wave(0.7, 0), 0], [1, 0],
                [0, wave(0.9, 1)], [wave(0.8, 2), wave(0.6, 3)], [1, wave(0.75, 4)],
                [0, 1], [wave(0.85, 5), 1], [1, 1]
            ],
            colors: Self.colors
        )
    }

    /// 6 秒に 1 回、左下から右上へ光が通る
    private func sheen(at time: TimeInterval) -> some View {
        let position = reduceMotion ? -1 : time.truncatingRemainder(dividingBy: 6) / 2.5 * 2 - 0.5
        return LinearGradient(
            stops: [
                .init(color: .clear, location: 0),
                .init(color: .white.opacity(0.45), location: 0.5),
                .init(color: .clear, location: 1)
            ],
            startPoint: UnitPoint(x: position - 0.3, y: 1.3 - position),
            endPoint: UnitPoint(x: position + 0.3, y: 0.7 - position)
        )
    }
}

/// ロゴの 1 文字。座標は元の画像 (1024 x 1024) の余白を除いたもの
private struct LogoLetter: Shape {
    static let size = CGSize(width: 584, height: 674)
    static let all = [
        LogoLetter(origin: CGPoint(x: 0, y: 0), points: k),
        LogoLetter(origin: CGPoint(x: 325.5, y: 0), points: n),
        LogoLetter(origin: CGPoint(x: 0, y: 366), points: z),
        LogoLetter(origin: CGPoint(x: 390, y: 366), points: k)
    ]

    private static let k: [CGPoint] = [
        .init(x: 0, y: 125), .init(x: 122.8, y: 0), .init(x: 183.5, y: 0),
        .init(x: 56, y: 130.1), .init(x: 183.5, y: 308), .init(x: 129.7, y: 308)
    ]
    private static let n: [CGPoint] = [
        .init(x: 0, y: 0), .init(x: 258.5, y: 0), .init(x: 258.5, y: 308), .init(x: 215.2, y: 308),
        .init(x: 215.2, y: 43.4), .init(x: 43.4, y: 43.4), .init(x: 43.4, y: 308), .init(x: 0, y: 308)
    ]
    private static let z: [CGPoint] = [
        .init(x: 4.3, y: 0), .init(x: 258.5, y: 0), .init(x: 258.5, y: 43.4), .init(x: 58.6, y: 264.6),
        .init(x: 258.5, y: 264.6), .init(x: 258.5, y: 308), .init(x: 0, y: 308), .init(x: 0, y: 264.6),
        .init(x: 200, y: 43.4), .init(x: 4.3, y: 43.4)
    ]

    let origin: CGPoint
    let points: [CGPoint]

    func path(in rect: CGRect) -> Path {
        let scale = min(rect.width / Self.size.width, rect.height / Self.size.height)
        return Path { path in
            path.addLines(
                points.map {
                    CGPoint(x: rect.minX + (origin.x + $0.x) * scale, y: rect.minY + (origin.y + $0.y) * scale)
                })
            path.closeSubpath()
        }
    }
}
