import Foundation

public enum OrderKeyError: Error, Equatable { case invalid(String) }

/// Fractional ordering keys: a key that sorts strictly between two others, so moving or inserting writes ONE row.
/// A port of the `fractional-indexing` library (CC0) with its default base-62 alphabet, checked against 700+ results
/// generated from the real library (schema/fixtures/order-keys.json). Keys compare as plain strings, never localised.
public enum OrderKey {
    private static let digits = Array("0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz".utf8)
    private static let zero = digits[0], last = digits[digits.count - 1]
    private static let lookup: [UInt8: Int] = Dictionary(uniqueKeysWithValues: digits.enumerated().map { ($1, $0) })
    private static let smallest = Array(("A" + String(repeating: "0", count: 26)).utf8)
    private static func lt(_ x: [UInt8], _ y: [UInt8]) -> Bool { x.lexicographicallyPrecedes(y) }
    private static func str(_ b: [UInt8]) -> String { String(decoding: b, as: UTF8.self) }

    /// A key strictly between `a` and `b` (nil = open end). Arguments given in the wrong order are swapped.
    public static func between(_ a: String?, _ b: String?) throws -> String {
        var a = a.map { Array($0.utf8) }, b = b.map { Array($0.utf8) }
        if let x = a { try validate(x) }
        if let y = b { try validate(y) }
        if let x = a, let y = b, lt(y, x) { a = y; b = x }

        guard let a = a else {
            guard let b = b else { return "a0" }
            let ib = try integerPart(b), fb = Array(b[ib.count...])
            if ib == smallest { return str(ib + (try midpoint([], fb))) }
            if lt(ib, b) { return str(ib) }
            guard let r = try decrement(ib) else { throw OrderKeyError.invalid("cannot decrement any more") }
            return str(r)
        }
        guard let b = b else {
            let ia = try integerPart(a), fa = Array(a[ia.count...])
            if let i = try increment(ia) { return str(i) }
            return str(ia + (try midpoint(fa, nil)))
        }
        let ia = try integerPart(a), fa = Array(a[ia.count...]), ib = try integerPart(b), fb = Array(b[ib.count...])
        if ia == ib { return str(ia + (try midpoint(fa, fb))) }
        guard let i = try increment(ia) else { throw OrderKeyError.invalid("cannot increment any more") }
        if lt(i, b) { return str(i) }
        return str(ia + (try midpoint(fa, nil)))
    }

    private static func midpoint(_ a: [UInt8], _ b: [UInt8]?) throws -> [UInt8] {
        if let b = b, !lt(a, b) { throw OrderKeyError.invalid("\(str(a)) >= \(str(b))") }
        if a.last == zero || b?.last == zero { throw OrderKeyError.invalid("trailing zero") }
        if let b = b, !b.isEmpty {
            var n = 0
            while n < b.count, (n < a.count ? a[n] : zero) == b[n] { n += 1 }       // longest common prefix, `a` padded with zeros
            if n > 0 { return Array(b[0..<n]) + (try midpoint(n < a.count ? Array(a[n...]) : [], Array(b[n...]))) }
        }
        let digitA = a.isEmpty ? 0 : lookup[a[0]]!
        let digitB = (b != nil && !b!.isEmpty) ? lookup[b![0]]! : digits.count
        if digitB - digitA > 1 { return [digits[(digitA + digitB + 1) / 2]] }       // the midpoint, rounding half up like JavaScript's Math.round
        if let b = b, b.count > 1 { return [b[0]] }                                  // first digits are consecutive
        return [digits[digitA]] + (try midpoint(a.isEmpty ? [] : Array(a[1...]), nil))
    }

    private static func integerLength(_ head: UInt8) throws -> Int {
        if head >= 97 && head <= 122 { return Int(head) - 97 + 2 }
        if head >= 65 && head <= 90 { return 90 - Int(head) + 2 }
        throw OrderKeyError.invalid("invalid order key head")
    }
    private static func integerPart(_ key: [UInt8]) throws -> [UInt8] {
        guard let h = key.first else { throw OrderKeyError.invalid("empty order key") }
        let n = try integerLength(h)
        guard n <= key.count else { throw OrderKeyError.invalid("invalid order key: \(str(key))") }
        return Array(key[0..<n])
    }
    private static func validate(_ key: [UInt8]) throws {
        if key == smallest { throw OrderKeyError.invalid("invalid order key: \(str(key))") }
        let i = try integerPart(key)
        if key.count > i.count, key.last == zero { throw OrderKeyError.invalid("invalid order key: \(str(key))") }
    }

    private static func increment(_ x: [UInt8]) throws -> [UInt8]? {
        guard x.count == (try integerLength(x[0])) else { throw OrderKeyError.invalid("invalid integer part") }
        let head = x[0]; var trailing: [UInt8] = []
        var i = x.count - 1
        while i >= 1 {
            let d = lookup[x[i]]! + 1
            if d == digits.count { trailing.insert(zero, at: 0) } else { return [head] + x[1..<i] + [digits[d]] + trailing }
            i -= 1
        }
        if head == 90 { return [97, zero] }              // "Z" -> "a0"
        if head == 122 { return nil }                    // "z": the largest integer
        let h = head + 1
        return [h] + (h > 97 ? trailing + [zero] : Array(trailing.dropFirst()))
    }
    private static func decrement(_ x: [UInt8]) throws -> [UInt8]? {
        guard x.count == (try integerLength(x[0])) else { throw OrderKeyError.invalid("invalid integer part") }
        let head = x[0]; var trailing: [UInt8] = []
        var i = x.count - 1
        while i >= 1 {
            let d = lookup[x[i]]! - 1
            if d == -1 { trailing.insert(last, at: 0) } else { return [head] + x[1..<i] + [digits[d]] + trailing }
            i -= 1
        }
        if head == 97 { return [90, last] }              // "a" -> "Z" + largest digit
        if head == 65 { return nil }                     // "A": the smallest integer
        let h = head - 1
        return [h] + (h < 90 ? trailing + [last] : Array(trailing.dropFirst()))
    }
}

/// Plain code-unit comparison (never localised). Ties are broken by id so every device orders siblings identically.
public func comparePosition(_ x: (position: String, id: String), _ y: (position: String, id: String)) -> Bool {
    x.position != y.position ? x.position.utf8.lexicographicallyPrecedes(y.position.utf8) : x.id.utf8.lexicographicallyPrecedes(y.id.utf8)
}
