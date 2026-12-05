import Foundation
import Testing
@testable import TallyCore

// These tests read the SAME files as packages/core/test/cross-language.test.ts. If Swift and TypeScript disagree, one of them fails.

@Suite struct OrderKeyConformance {
    @Test func everyKeyMatchesWhatTheRealLibraryReturned() throws {
        let f = try Fixtures.json("order-keys.json") as! [String: Any]
        let cases = f["between"] as! [[String: Any]]
        #expect(cases.count > 500)
        var wrong: [String] = []
        for c in cases {
            let a = c["a"] as? String, b = c["b"] as? String, expect = c["expect"] as! String
            let got = try OrderKey.between(a, b)
            if got != expect { wrong.append("between(\(a ?? "nil"), \(b ?? "nil")) = \(got), expected \(expect)") }
        }
        #expect(wrong.isEmpty, "\(wrong.count) differ, first: \(wrong.first ?? "")")
    }

    @Test func inputsTheLibraryRefusesAreRefused() throws {
        let f = try Fixtures.json("order-keys.json") as! [String: Any]
        for c in f["invalid"] as! [[String: Any]] {
            let a = c["a"] as? String, b = c["b"] as? String
            #expect(throws: OrderKeyError.self) { try OrderKey.between(a, b) }
        }
    }

    @Test func swappedArgumentsAreAccepted() throws {
        #expect(try OrderKey.between("a1", "a0") == OrderKey.between("a0", "a1"))
    }

    @Test func keysAlwaysSortBetweenTheirNeighbours() throws {
        var list: [String] = []
        var seed: UInt64 = 7
        func rnd(_ n: Int) -> Int { seed = seed &* 6364136223846793005 &+ 1442695040888963407; return Int((seed >> 33) % UInt64(n)) }
        for _ in 0..<2000 {
            let at = rnd(list.count + 1)
            let k = try OrderKey.between(at > 0 ? list[at - 1] : nil, at < list.count ? list[at] : nil)
            list.insert(k, at: at)
        }
        #expect(list == list.sorted { $0.utf8.lexicographicallyPrecedes($1.utf8) })
        #expect(Set(list).count == list.count)
    }
}

@Suite struct TimestampConformance {
    @Test func everyTimestampMatchesWhatNormIsoReturned() throws {
        let f = try Fixtures.json("timestamps.json") as! [String: Any]
        for c in f["cases"] as! [[String: Any]] {
            let input = c["input"] as! String
            #expect(Iso.normalize(input) == c["expect"] as? String, "input: \(input)")
        }
    }

    @Test func formatsAndParsesAcrossTheCalendar() {
        #expect(Iso.format(millis: 0) == "1970-01-01T00:00:00.000Z")
        #expect(Iso.format(millis: -1) == "1969-12-31T23:59:59.999Z")
        // every day from 1900 to 2200 round-trips (leap years, century rules)
        var ms = Iso.parseMillis("1900-01-01T00:00:00Z")!
        let end = Iso.parseMillis("2200-01-01T00:00:00Z")!
        var bad = 0
        while ms < end { if Iso.parseMillis(Iso.format(millis: ms)) != ms { bad += 1 }; ms += 86_400_000 + 12_345_678 % 86_400_000 }
        #expect(bad == 0)
        #expect(Iso.normalize("2100-02-29T00:00:00Z") == nil)       // 2100 is not a leap year
        #expect(Iso.normalize("2000-02-29T00:00:00Z") == "2000-02-29T00:00:00.000Z")
    }

    @Test func dayMaths() {
        #expect(Iso.dayDiff("2026-12-19", "2026-12-26") == 7)
        #expect(Iso.dayDiff("2026-12-19T23:59:00Z", "2026-12-19") == 0)
        #expect(Iso.dayDiff("2026-12-31", "2027-01-01") == 1)
        #expect(Iso.dayDiff("nope", "2027-01-01") == nil)
    }
}

@Suite struct Ulids {
    @Test func looksRightAndIsMonotonic() {
        var now: Int64 = 1_800_000_000_000
        let gen = UlidGenerator(clock: { now }, random: { [30] + [UInt8](repeating: 31, count: 15) })     // nearly the worst case: the second id carries through 15 places
        let a = gen.next(), b = gen.next()                                                          // same millisecond: carries all the way
        now += 1; let c = gen.next()
        #expect([a, b, c].allSatisfy(UlidGenerator.isUlid))
        #expect(a < b && b < c)
        #expect(Set((0..<1000).map { _ in UlidGenerator.shared.next() }).count == 1000)
    }
}
