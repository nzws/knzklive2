#if canImport(ScreenCaptureKit) && !targetEnvironment(simulator)
import Accelerate
import CoreMedia
import CoreVideo
import VideoToolbox

/// 画面を配信サイズに縮め、余りを黒で埋める。
///
/// ふだんは VideoToolbox に任せる。裏に回って使えなくなったときは CPU で縮める。
final class FrameFitter {
    private static let retryInterval = 5.0

    private let width: Int
    private let height: Int
    private let onEvent: @Sendable (String) -> Void
    private var session: VTPixelTransferSession?
    private var retryAt = 0.0
    private var lastProblem = ""
    private var pool: CVPixelBufferPool?
    private var poolFormat: OSType = 0

    init(size: CGSize, onEvent: @escaping @Sendable (String) -> Void) {
        width = Int(size.width)
        height = Int(size.height)
        self.onEvent = onEvent
    }

    func fit(_ source: CVPixelBuffer) -> CVPixelBuffer? {
        if CVPixelBufferGetWidth(source) == width, CVPixelBufferGetHeight(source) == height { return source }
        guard let destination = makeBuffer(format: CVPixelBufferGetPixelFormatType(source)) else {
            report("縮小先のメモリが足りません")
            return nil
        }

        let now = CMClock.hostTimeClock.time.seconds
        if now >= retryAt {
            let status = transfer(source, to: destination)
            if status == noErr {
                if !lastProblem.isEmpty { onEvent("映像の縮小が戻りました") }
                lastProblem = ""
                return destination
            }
            if let session { VTPixelTransferSessionInvalidate(session) }
            session = nil
            retryAt = now + Self.retryInterval
            report("映像を縮小できないため CPU で縮めます (\(status))")
        }

        guard scaleOnCPU(source, to: destination) else {
            report("CPU でも映像を縮小できません")
            return nil
        }
        return destination
    }

    private func report(_ problem: String) {
        guard problem != lastProblem else { return }
        lastProblem = problem
        onEvent("⚠️ \(problem)")
    }

    private func transfer(_ source: CVPixelBuffer, to destination: CVPixelBuffer) -> OSStatus {
        if session == nil {
            let status = VTPixelTransferSessionCreate(allocator: nil, pixelTransferSessionOut: &session)
            guard status == noErr, let session else { return status }
            VTSessionSetProperty(
                session, key: kVTPixelTransferPropertyKey_ScalingMode,
                value: kVTScalingMode_Letterbox)
            VTSessionSetProperty(session, key: kVTPixelTransferPropertyKey_RealTime, value: kCFBooleanTrue)
        }
        guard let session else { return kVTAllocationFailedErr }
        return VTPixelTransferSessionTransferImage(session, from: source, to: destination)
    }

    // MARK: CPU での縮小

    private func scaleOnCPU(_ source: CVPixelBuffer, to destination: CVPixelBuffer) -> Bool {
        let format = CVPixelBufferGetPixelFormatType(source)
        let isFullRange = format == kCVPixelFormatType_420YpCbCr8BiPlanarFullRange
        guard isFullRange || format == kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange else { return false }

        let sourceWidth = CVPixelBufferGetWidth(source)
        let sourceHeight = CVPixelBufferGetHeight(source)
        let scale = min(Double(width) / Double(sourceWidth), Double(height) / Double(sourceHeight))
        // 色の面は縦横とも半分なので、位置と大きさを偶数に揃える
        let fittedWidth = min(Int(Double(sourceWidth) * scale / 2) * 2, width)
        let fittedHeight = min(Int(Double(sourceHeight) * scale / 2) * 2, height)
        let left = (width - fittedWidth) / 4 * 2
        let top = (height - fittedHeight) / 4 * 2

        guard CVPixelBufferLockBaseAddress(source, .readOnly) == kCVReturnSuccess else { return false }
        defer { CVPixelBufferUnlockBaseAddress(source, .readOnly) }
        guard CVPixelBufferLockBaseAddress(destination, []) == kCVReturnSuccess else { return false }
        defer { CVPixelBufferUnlockBaseAddress(destination, []) }

        for plane in 0..<2 {
            guard let from = CVPixelBufferGetBaseAddressOfPlane(source, plane),
                let to = CVPixelBufferGetBaseAddressOfPlane(destination, plane)
            else { return false }
            let toStride = CVPixelBufferGetBytesPerRowOfPlane(destination, plane)
            let planeHeight = CVPixelBufferGetHeightOfPlane(destination, plane)
            let black: Int32 = plane == 1 ? 128 : (isFullRange ? 0 : 16)
            memset(to, black, toStride * planeHeight)

            // 色の面は 2 バイトで 1 画素なので、横のバイト位置は明るさの面と同じになる
            let divisor = plane + 1
            var input = vImage_Buffer(
                data: from,
                height: vImagePixelCount(CVPixelBufferGetHeightOfPlane(source, plane)),
                width: vImagePixelCount(CVPixelBufferGetWidthOfPlane(source, plane)),
                rowBytes: CVPixelBufferGetBytesPerRowOfPlane(source, plane)
            )
            var output = vImage_Buffer(
                data: to + top / divisor * toStride + left,
                height: vImagePixelCount(fittedHeight / divisor),
                width: vImagePixelCount(fittedWidth / divisor),
                rowBytes: toStride
            )
            let error =
                plane == 0
                ? vImageScale_Planar8(&input, &output, nil, vImage_Flags(kvImageNoFlags))
                : vImageScale_CbCr8(&input, &output, nil, vImage_Flags(kvImageNoFlags))
            guard error == kvImageNoError else { return false }
        }
        CVBufferPropagateAttachments(source, destination)
        return true
    }

    private func makeBuffer(format: OSType) -> CVPixelBuffer? {
        if pool == nil || poolFormat != format {
            pool = nil
            CVPixelBufferPoolCreate(
                nil, nil,
                [
                    kCVPixelBufferWidthKey: width,
                    kCVPixelBufferHeightKey: height,
                    kCVPixelBufferPixelFormatTypeKey: format,
                    kCVPixelBufferIOSurfacePropertiesKey: [:] as CFDictionary
                ] as CFDictionary, &pool)
            poolFormat = format
        }
        guard let pool else { return nil }
        var buffer: CVPixelBuffer?
        CVPixelBufferPoolCreatePixelBufferWithAuxAttributes(
            nil, pool, [kCVPixelBufferPoolAllocationThresholdKey: 8] as CFDictionary, &buffer
        )
        return buffer
    }
}
#endif
