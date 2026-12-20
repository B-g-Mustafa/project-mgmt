import Foundation

/// Project colours. A subproject without a colour of its own is drawn as a shade of its parent's: same hue, a step lighter for
/// each level of nesting (darker if the colour is already pale), and a small extra step by position among its siblings.
/// The arithmetic is the same as `colourVariant` in apps/web/src/colors.ts, checked against schema/fixtures/colour-variants.json.
public enum ProjectColor {
    /// The choices offered when picking a colour (the same five as the web and Mac apps).
    public static let palette = ["#257de0", "#00b894", "#f47230", "#6a4ce2", "#ee7fac"]
    public static let fallback = palette[0]

    public static func isHex(_ s: String) -> Bool {
        s.utf8.count == 7 && s.hasPrefix("#") && s.dropFirst().allSatisfy { $0.isHexDigit }
    }

    private static func hsl(_ hex: String) -> (h: Double, s: Double, l: Double) {
        let n = Int(hex.dropFirst(), radix: 16) ?? 0
        let r = Double((n >> 16) & 255) / 255, g = Double((n >> 8) & 255) / 255, b = Double(n & 255) / 255
        let mx = max(r, g, b), mn = min(r, g, b), l = (mx + mn) / 2, d = mx - mn
        if d == 0 { return (0, 0, l) }
        let s = d / (1 - abs(2 * l - 1))
        let h = mx == r ? ((g - b) / d).truncatingRemainder(dividingBy: 6) : mx == g ? (b - r) / d + 2 : (r - g) / d + 4
        return ((h * 60 + 360).truncatingRemainder(dividingBy: 360), s, l)
    }
    private static func hex(_ h: Double, _ s: Double, _ l: Double) -> String {
        let c = (1 - abs(2 * l - 1)) * s, x = c * (1 - abs((h / 60).truncatingRemainder(dividingBy: 2) - 1)), m = l - c / 2
        let (r, g, b): (Double, Double, Double) = h < 60 ? (c, x, 0) : h < 120 ? (x, c, 0) : h < 180 ? (0, c, x) : h < 240 ? (0, x, c) : h < 300 ? (x, 0, c) : (c, 0, x)
        func byte(_ v: Double) -> Int { Int(((v + m) * 255).rounded()) }          // JavaScript's Math.round and Swift's .rounded() agree for these (non-negative) values
        return String(format: "#%02x%02x%02x", byte(r), byte(g), byte(b))
    }

    public static func variant(of base: String, depth: Int, siblingIndex: Int = 0) -> String {
        let (h, s, l) = hsl(base)
        let step = 0.11 * Double(depth) + 0.045 * Double(siblingIndex % 3)
        let nl = l > 0.62 ? l - step : l + step
        return hex(h, max(0, s * (1 - 0.06 * Double(depth))), min(0.88, max(0.2, nl)))
    }
}

public extension Workspace {
    /// The colour to draw a project in: its own, else a shade of the nearest ancestor that has one, else the default.
    func color(ofProject id: String) -> String {
        var chain: [Project] = []
        var cur = projects[id]
        while let p = cur { chain.append(p); cur = p.parentId.flatMap { projects[$0] } }          // self first, then upwards
        guard let own = chain.first else { return ProjectColor.fallback }
        for (i, p) in chain.enumerated() {
            guard let c = p.color, ProjectColor.isHex(c) else { continue }
            if i == 0 { return c }
            let siblings = subprojects(of: own.parentId)
            return ProjectColor.variant(of: c, depth: i, siblingIndex: max(0, siblings.firstIndex { $0.id == id } ?? 0))
        }
        return ProjectColor.fallback
    }
}
