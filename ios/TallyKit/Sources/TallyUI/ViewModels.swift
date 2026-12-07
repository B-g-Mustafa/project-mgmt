import SwiftUI
import TallyCore
import TallySync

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
}
public struct TaskNode: Identifiable {
    public let id: String
    public let task: TaskItem
    public let counts: Counts
    public let children: [TaskNode]?          // nil for a leaf: no disclosure arrow
}

public extension Workspace {
    func projectNodes(of parent: String?) -> [ProjectNode] { subprojects(of: parent).map { ProjectNode(id: $0.id, project: $0, counts: counts(project: $0.id)) } }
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
