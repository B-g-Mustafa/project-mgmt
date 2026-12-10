import Foundation

/// ULID: 48-bit time + 80 bits of randomness, 26 Crockford-base32 characters. Sortable by creation time and
/// monotonic within one millisecond, so any device can mint ids offline without collisions.
public final class UlidGenerator: @unchecked Sendable {
    private static let alphabet = Array("0123456789ABCDEFGHJKMNPQRSTVWXYZ".utf8)
    private let lock = NSLock()
    private var lastTime: Int64 = -1
    private var lastRandom = [UInt8](repeating: 0, count: 16)
    private let clock: () -> Int64
    private let random: () -> [UInt8]

    public init(clock: @escaping () -> Int64 = { Int64(Date().timeIntervalSince1970 * 1000) },
                random: @escaping () -> [UInt8] = { (0..<16).map { _ in UInt8.random(in: 0...255) & 31 } }) {
        self.clock = clock; self.random = random
    }

    public static let shared = UlidGenerator()

    public func next() -> String {
        lock.lock(); defer { lock.unlock() }
        let time = clock()
        if time == lastTime {
            var i = 15
            while i >= 0 { if lastRandom[i] < 31 { lastRandom[i] += 1; break }; lastRandom[i] = 0; i -= 1 }
        } else { lastTime = time; lastRandom = random().map { $0 & 31 } }
        var t = time, head = [UInt8](repeating: 0, count: 10)
        for i in stride(from: 9, through: 0, by: -1) { head[i] = Self.alphabet[Int(t % 32)]; t /= 32 }
        return String(decoding: head + lastRandom.map { Self.alphabet[Int($0)] }, as: UTF8.self)
    }

    public static func isUlid(_ s: String) -> Bool {
        s.utf8.count == 26 && s.utf8.allSatisfy { c in alphabet.contains(c) }
    }
}
