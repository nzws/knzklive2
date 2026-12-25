import AVFoundation
import PhotosUI
import SwiftUI

/// サムネイル。タップすると、カメラか写真から選んで差し替えられる。
struct ThumbnailButton: View {
    /// 選んだばかりの画像。なければ url を表示する
    var image: UIImage?
    var url: URL?
    var isLoading = false
    /// 選んだ写真を読み込んでいる間 true にする。iCloud の写真は時間がかかる
    var isReading: Binding<Bool>?
    let onPick: (UIImage) -> Void
    /// 画像を外せるときだけ渡す
    var onRemove: (() -> Void)?

    @State private var showsChoices = false
    @State private var showsPhotos = false
    @State private var showsCamera = false
    @State private var item: PhotosPickerItem?
    @State private var reading: Task<Void, Never>?
    @State private var errorMessage: String?

    var body: some View {
        Button {
            showsChoices = true
        } label: {
            Color.black.opacity(0.35)
                .aspectRatio(16 / 9, contentMode: .fit)
                .overlay { picture }
                .overlay(alignment: .bottomTrailing) { badge }
                .overlay { if isLoading || reading != nil { ProgressView().controlSize(.large) } }
                .clipShape(.rect(cornerRadius: Theme.radius))
                .overlay(RoundedRectangle(cornerRadius: Theme.radius).strokeBorder(Theme.border))
                .contentShape(.rect(cornerRadius: Theme.radius))
        }
        .buttonStyle(PressableStyle())
        .disabled(isLoading)
        .accessibilityLabel("サムネイル画像を変更")
        .confirmationDialog("サムネイル画像", isPresented: $showsChoices) {
            if UIImagePickerController.isSourceTypeAvailable(.camera) {
                Button("カメラで撮る", action: openCamera)
            }
            Button("写真から選ぶ") { showsPhotos = true }
            if let onRemove, image != nil || url != nil {
                Button("画像を外す", role: .destructive) {
                    cancelReading()
                    onRemove()
                }
            }
        }
        .photosPicker(isPresented: $showsPhotos, selection: $item, matching: .images)
        .fullScreenCover(isPresented: $showsCamera) {
            CameraPicker(onPick: pick).ignoresSafeArea()
        }
        .onChange(of: item) { _, item in
            guard let item else { return }
            self.item = nil
            // 選び直したら、前の写真があとから届いても使わない
            cancelReading()
            isReading?.wrappedValue = true
            reading = Task { await load(item) }
        }
        .errorAlert($errorMessage)
    }

    @ViewBuilder
    private var picture: some View {
        if let image {
            fitted(Image(uiImage: image))
        } else if let url {
            AsyncImage(url: url) {
                fitted($0)
            } placeholder: {
                ProgressView()
            }
        } else {
            ViewThatFits {
                VStack(spacing: 8) {
                    Image(systemName: "photo.badge.plus").font(.largeTitle)
                    Text("画像を選ぶ").font(.subheadline)
                }
                Image(systemName: "photo.badge.plus").font(.title2)
            }
            .foregroundStyle(Theme.secondary)
        }
    }

    /// 16:9 でない画像も切り取らずに見せ、余白は同じ画像をぼかして埋める
    private func fitted(_ image: Image) -> some View {
        image.resizable().scaledToFit()
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background { image.resizable().scaledToFill().blur(radius: 24).opacity(0.6) }
    }

    @ViewBuilder
    private var badge: some View {
        if image != nil || url != nil {
            Image(systemName: "camera.fill")
                .font(.footnote)
                .foregroundStyle(.white)
                .padding(10)
                .background(.black.opacity(0.55), in: .circle)
                .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
                .padding(10)
        }
    }

    private func openCamera() {
        Task {
            if await AVCaptureDevice.requestAccess(for: .video) {
                showsCamera = true
            } else {
                errorMessage = "カメラが許可されていません。「設定」アプリの Streamers でオンにしてください。"
            }
        }
    }

    private func load(_ item: PhotosPickerItem) async {
        let data = try? await item.loadTransferable(type: Data.self)
        guard !Task.isCancelled else { return }
        cancelReading()
        guard let image = data.flatMap(UIImage.init(data:)) else {
            errorMessage = "この画像は読み込めませんでした。"
            return
        }
        onPick(image)
    }

    private func pick(_ image: UIImage) {
        cancelReading()
        onPick(image)
    }

    private func cancelReading() {
        reading?.cancel()
        reading = nil
        isReading?.wrappedValue = false
    }
}

private struct CameraPicker: UIViewControllerRepresentable {
    let onPick: (UIImage) -> Void
    @Environment(\.dismiss) private var dismiss

    func makeUIViewController(context: Context) -> UIImagePickerController {
        let controller = UIImagePickerController()
        controller.sourceType = .camera
        controller.delegate = context.coordinator
        return controller
    }

    func updateUIViewController(_ controller: UIImagePickerController, context: Context) {}

    func makeCoordinator() -> Coordinator {
        Coordinator(onPick: onPick, onFinish: { dismiss() })
    }

    final class Coordinator: NSObject, UIImagePickerControllerDelegate, UINavigationControllerDelegate {
        private let onPick: (UIImage) -> Void
        private let onFinish: () -> Void

        init(onPick: @escaping (UIImage) -> Void, onFinish: @escaping () -> Void) {
            self.onPick = onPick
            self.onFinish = onFinish
        }

        func imagePickerController(
            _ picker: UIImagePickerController,
            didFinishPickingMediaWithInfo info: [UIImagePickerController.InfoKey: Any]
        ) {
            if let image = info[.originalImage] as? UIImage { onPick(image) }
            onFinish()
        }

        func imagePickerControllerDidCancel(_ picker: UIImagePickerController) { onFinish() }
    }
}

extension UIImage {
    /// サーバーの上限 (5 MB) に収まる JPEG。撮影場所などの情報は残らない
    func thumbnailJPEG() -> Data? {
        let maximum: CGFloat = 1920
        let scale = min(maximum / max(size.width, size.height), 1)
        let target = CGSize(width: size.width * scale, height: size.height * scale)
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        format.opaque = true
        return UIGraphicsImageRenderer(size: target, format: format).jpegData(withCompressionQuality: 0.85) { _ in
            draw(in: CGRect(origin: .zero, size: target))
        }
    }
}
