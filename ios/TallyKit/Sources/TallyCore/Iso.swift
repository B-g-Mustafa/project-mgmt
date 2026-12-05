import Foundation

/// Timestamps as the TypeScript side writes them: always `YYYY-MM-DDTHH:mm:ss.SSSZ` (UTC, milliseconds), so plain string
/// comparison is chronological. Postgres sends microseconds and `+00:00`; both are accepted and normalised.
/// Parsing is done by hand (no DateFormatter): it is fast, locale-proof, and checked against schema/fixtures/timestamps.json.
public enum Iso {
    /// Milliseconds since 1970-01-01T00:00:00Z, or nil if `s` is not `YYYY-MM-DDTHH:MM:SS[.fff…](Z|±HH:MM)`.
    public static func parseMillis(_ s: String) -> Int64? {
        let u = Array(s.utf8); var i = 0
        func digits(_ n: Int) -> Int? {
            guard i + n <= u.count else { return nil }
            var v = 0
            for k in 0..<n { let c = u[i + k]; guard c >= 48 && c <= 57 else { return nil }; v = v * 10 + Int(c - 48) }
            i += n; return v
        }
        func eat(_ c: Character) -> Bool { if i < u.count, u[i] == c.asciiValue! { i += 1; return true }; return false }
        guard let y = digits(4), eat("-"), let mo = digits(2), eat("-"), let d = digits(2), eat("T"),
              let h = digits(2), eat(":"), let mi = digits(2), eat(":"), let sec = digits(2) else { return nil }
        var ms = 0
        if eat(".") {
            var n = 0, seen = 0
            while i < u.count, u[i] >= 48, u[i] <= 57 { if seen < 3 { ms = ms * 10 + Int(u[i] - 48); n += 1 }; seen += 1; i += 1 }   // keep 3 digits, truncate the rest (as JavaScript does)
            guard seen > 0 else { return nil }
            while n < 3 { ms *= 10; n += 1 }
        }
        var offsetMinutes = 0
        if eat("Z") { /* UTC */ }
        else if i < u.count, u[i] == 43 || u[i] == 45 {
            let sign = u[i] == 45 ? -1 : 1; i += 1
            guard let oh = digits(2), eat(":"), let om = digits(2), oh <= 23, om <= 59 else { return nil }
            offsetMinutes = sign * (oh * 60 + om)
        } else { return nil }
        guard i == u.count, mo >= 1, mo <= 12, d >= 1, d <= daysInMonth(y, mo), h <= 23, mi <= 59, sec <= 59 else { return nil }
        let days = daysFromCivil(y, mo, d)
        return ((Int64(days) * 86_400 + Int64(h * 3600 + mi * 60 + sec) - Int64(offsetMinutes * 60)) * 1000) + Int64(ms)
    }

    /// `2026-12-10T10:00:00.123Z`
    public static func format(millis: Int64) -> String {
        let days = Int(floorDiv(millis, 86_400_000)), rem = Int(millis - Int64(days) * 86_400_000)
        let (y, m, d) = civilFromDays(days)
        let h = rem / 3_600_000, mi = rem % 3_600_000 / 60_000, s = rem % 60_000 / 1000, ms = rem % 1000
        return String(format: "%04d-%02d-%02dT%02d:%02d:%02d.%03dZ", y, m, d, h, mi, s, ms)
    }

    /// Normalise any accepted timestamp to the canonical form, or nil.
    public static func normalize(_ s: String) -> String? { parseMillis(s).map { format(millis: $0) } }

    public static func now(_ clock: () -> Date = Date.init) -> String { format(millis: Int64((clock().timeIntervalSince1970 * 1000).rounded(.down))) }

    /// Calendar days from `a` to `b` (`YYYY-MM-DD…`, time part ignored). Positive when `b` is later.
    public static func dayDiff(_ a: String, _ b: String) -> Int? {
        guard let x = dayNumber(a), let y = dayNumber(b) else { return nil }
        return y - x
    }
    public static func dayNumber(_ s: String) -> Int? {
        let p = Array(s.prefix(10).utf8)
        guard p.count == 10, p[4] == 45, p[7] == 45, let y = Int(String(decoding: p[0..<4], as: UTF8.self)), let m = Int(String(decoding: p[5..<7], as: UTF8.self)), let d = Int(String(decoding: p[8..<10], as: UTF8.self)),
              m >= 1, m <= 12, d >= 1, d <= daysInMonth(y, m) else { return nil }
        return daysFromCivil(y, m, d)
    }

    // Howard Hinnant's civil-calendar algorithms (public domain).
    static func daysFromCivil(_ y0: Int, _ m: Int, _ d: Int) -> Int {
        let y = m <= 2 ? y0 - 1 : y0
        let era = (y >= 0 ? y : y - 399) / 400, yoe = y - era * 400
        let doy = (153 * (m + (m > 2 ? -3 : 9)) + 2) / 5 + d - 1
        let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy
        return era * 146_097 + doe - 719_468
    }
    static func civilFromDays(_ z0: Int) -> (Int, Int, Int) {
        let z = z0 + 719_468
        let era = (z >= 0 ? z : z - 146_096) / 146_097, doe = z - era * 146_097
        let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365
        let doy = doe - (365 * yoe + yoe / 4 - yoe / 100), mp = (5 * doy + 2) / 153
        let d = doy - (153 * mp + 2) / 5 + 1, m = mp < 10 ? mp + 3 : mp - 9
        return (yoe + era * 400 + (m <= 2 ? 1 : 0), m, d)
    }
    static func daysInMonth(_ y: Int, _ m: Int) -> Int {
        if m == 2 { return (y % 4 == 0 && y % 100 != 0) || y % 400 == 0 ? 29 : 28 }
        return [4, 6, 9, 11].contains(m) ? 30 : 31
    }
    private static func floorDiv(_ a: Int64, _ b: Int64) -> Int64 { let q = a / b; return (a % b != 0 && (a < 0) != (b < 0)) ? q - 1 : q }
}
