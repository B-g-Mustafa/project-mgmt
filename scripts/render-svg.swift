// Renders an SVG to a square PNG of a given pixel size (macOS only).
//   swift scripts/render-svg.swift input.svg output.png 512 [opaque]
// Transparency is kept. `opaque` flattens onto white and writes a PNG with no alpha channel at all,
// which the iOS App Store requires for the app icon.
import AppKit
import ImageIO
import UniformTypeIdentifiers

let a = CommandLine.arguments
let opaque = a.count == 5 && a[4] == "opaque"
guard a.count == 4 || opaque, let size = Int(a[3]), let img = NSImage(contentsOf: URL(fileURLWithPath: a[1])) else {
    FileHandle.standardError.write(Data("usage: render-svg.swift in.svg out.png size [opaque]\n".utf8)); exit(1)
}
let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: size, pixelsHigh: size, bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
NSGraphicsContext.saveGraphicsState()
NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
NSGraphicsContext.current?.imageInterpolation = .high
img.draw(in: NSRect(x: 0, y: 0, width: size, height: size), from: .zero, operation: .sourceOver, fraction: 1)
NSGraphicsContext.restoreGraphicsState()

let out = URL(fileURLWithPath: a[2])
if !opaque {
    try! rep.representation(using: .png, properties: [:])!.write(to: out)
} else {
    let ctx = CGContext(data: nil, width: size, height: size, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!
    ctx.setFillColor(CGColor(red: 1, green: 1, blue: 1, alpha: 1)); ctx.fill(CGRect(x: 0, y: 0, width: size, height: size))
    ctx.draw(rep.cgImage!, in: CGRect(x: 0, y: 0, width: size, height: size))
    let dest = CGImageDestinationCreateWithURL(out as CFURL, UTType.png.identifier as CFString, 1, nil)!
    CGImageDestinationAddImage(dest, ctx.makeImage()!, nil)
    precondition(CGImageDestinationFinalize(dest))
}
