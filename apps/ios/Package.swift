// swift-tools-version: 6.2
import PackageDescription

// ユニットテスト用。アプリのうち iOS の画面や機器を使わない部分を、シミュレータなしで Mac の上で確かめる。
// アプリのビルドには KnzkLive.xcodeproj を使う
let package = Package(
    name: "KnzkLiveTests",
    platforms: [.macOS(.v26)],
    targets: [
        .target(
            name: "KnzkLive",
            path: "KnzkLive",
            sources: [
                "API/Account.swift",
                "API/FediversePost.swift",
                "API/HTTPLiveService.swift",
                "API/LiveService.swift",
                "API/LiveSocket.swift",
                "API/Models.swift",
                "Audio/MicrophoneCapture.swift",
                "Audio/MicrophoneGap.swift"
            ]
        ),
        .testTarget(name: "KnzkLiveTests", dependencies: ["KnzkLive"], path: "Tests")
    ],
    swiftLanguageModes: [.v5]
)
