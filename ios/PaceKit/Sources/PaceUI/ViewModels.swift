import SwiftUI
import PaceCore
import PaceSync

/// The wording and colour of the sync indicator: the same words the web app's pill uses.
public struct SyncSummary: Equatable {
    public enum Tone { case ok, busy, warn }
    public let label: String
    public let tone: Tone

    public init(_ s: SyncStatus, signedIn: Bool = true) {
        if !signedIn { label = "Sign in to sync"; tone = .warn; return }
        switch s.state {
        case .syncing: label = "Syncing…"; tone = .busy
        case .offline: label = s.pending > 0 ? "Offline · \(s.pending) waiting" : "Offline"; tone = .warn
        case .signedOut: label = "Sign in again"; tone = .warn
        case .unavailable: label = "Server unavailable · will retry"; tone = .warn
        case .idle: label = s.pending > 0 ? "\(s.pending) waiting to upload" : "Synced"; tone = s.pending > 0 ? .busy : .ok
        }
    }
}

/// A node of the project list or the task outline, shaped for `List(_, children:)`.
public struct ProjectNode: Identifiable {
    public let id: String
    public let project: Project
    public let counts: Counts
    /// The colour to draw it in: its own, or a shade of its parent's.
    public let color: String
    public let children: [ProjectNode]?          // nil when it has no subprojects: no disclosure arrow
}
public struct TaskNode: Identifiable {
    public let id: String
    public let task: TaskItem
    public let counts: Counts
    public let children: [TaskNode]?          // nil for a leaf: no disclosure arrow
}

public extension Workspace {
    /// The project list as a tree (subprojects nested under their project).
    func projectNodes(of parent: String?) -> [ProjectNode] {
        subprojects(of: parent).map { p in
            let kids = projectNodes(of: p.id)
            return ProjectNode(id: p.id, project: p, counts: counts(project: p.id), color: color(ofProject: p.id), children: kids.isEmpty ? nil : kids)
        }
    }
    func taskNodes(roots: [TaskItem]) -> [TaskNode] {
        roots.map { t in
            let kids = children(of: t.id)
            return TaskNode(id: t.id, task: t, counts: counts(task: t.id), children: kids.isEmpty ? nil : taskNodes(roots: kids))
        }
    }
    func taskOutline(project id: String) -> [TaskNode] { taskNodes(roots: rootTasks(of: id)) }
}

public extension Color {
    /// `#RRGGBB` (a project's colour), or nil.
    init?(hex: String?) {
        guard var h = hex?.trimmingCharacters(in: .whitespaces), h.hasPrefix("#") else { return nil }
        h.removeFirst()
        guard h.count == 6, let v = UInt32(h, radix: 16) else { return nil }
        self.init(red: Double((v >> 16) & 255) / 255, green: Double((v >> 8) & 255) / 255, blue: Double(v & 255) / 255)
    }
}

/// Light, dark, or whatever the phone is set to.
public enum ThemeChoice: String, CaseIterable, Sendable, Identifiable {
    case system, light, dark
    public var id: String { rawValue }
    public var label: String { switch self { case .system: return "Automatic"; case .light: return "Light"; case .dark: return "Dark" } }
    public var icon: String { switch self { case .system: return "circle.lefthalf.filled"; case .light: return "sun.max"; case .dark: return "moon" } }
    /// nil lets the system decide.
    public var colorScheme: ColorScheme? { switch self { case .system: return nil; case .light: return .light; case .dark: return .dark } }
}

/// Dates in forms: the app stores a due date as `YYYY-MM-DD` text, a DatePicker works with `Date`.
public enum DayText {
    /// The calendar day of `date` in the user's time zone, as YYYY-MM-DD.
    public static func string(_ date: Date, calendar: Calendar = .current) -> String {
        let c = calendar.dateComponents([.year, .month, .day], from: date)
        return String(format: "%04d-%02d-%02d", c.year ?? 1970, c.month ?? 1, c.day ?? 1)
    }
    /// Midday of that day (so a time-zone change cannot move it to the neighbouring day), or nil if it is not a real date.
    public static func date(_ text: String?, calendar: Calendar = .current) -> Date? {
        guard let text, Iso.dayNumber(text) != nil, text.count == 10 else { return nil }
        let p = text.split(separator: "-").compactMap { Int($0) }
        return calendar.date(from: DateComponents(year: p[0], month: p[1], day: p[2], hour: 12))
    }
}

public extension Workspace {
    /// Every project, depth first (a project before its subprojects), with its nesting depth: for a "move under…" picker.
    /// `excludingTree` leaves out a project and everything inside it, because a project cannot be moved into itself.
    func projectOutline(excludingTree: String? = nil) -> [(project: Project, depth: Int)] {
        var out: [(Project, Int)] = []
        func walk(_ parent: String?, _ depth: Int) {
            for p in subprojects(of: parent) where p.id != excludingTree { out.append((p, depth)); walk(p.id, depth + 1) }
        }
        walk(nil, 0)
        return out
    }
}
