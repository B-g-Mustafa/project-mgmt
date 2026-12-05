import Foundation

/// The fixtures shared with the TypeScript tests: <repo>/schema/fixtures
enum Fixtures {
    static let dir: URL = URL(fileURLWithPath: #filePath)           // …/ios/TallyKit/Tests/TallyTests/Fixtures.swift
        .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        .appendingPathComponent("schema/fixtures")
    static func data(_ name: String) throws -> Data { try Data(contentsOf: dir.appendingPathComponent(name)) }
    static func json(_ name: String) throws -> Any { try JSONSerialization.jsonObject(with: data(name)) }
    static let sample: URL = dir.deletingLastPathComponent().appendingPathComponent("sample-project.json")
}
