import SwiftUI
import PaceCore

/// A ring that fills as work gets done. Read aloud as "3 of 4 done, 75 percent".
public struct ProgressRing: View {
    let counts: Counts
    var size: CGFloat
    var line: CGFloat
    var tint: Color
    public init(counts: Counts, size: CGFloat = 34, line: CGFloat = 4, tint: Color = .accentColor) { self.counts = counts; self.size = size; self.line = line; self.tint = tint }

    public var body: some View {
        ZStack {
            Circle().stroke(Color.secondary.opacity(0.2), lineWidth: line)
            Circle().trim(from: 0, to: counts.fraction).stroke(counts.total > 0 && counts.done == counts.total ? Color.green : tint, style: StrokeStyle(lineWidth: line, lineCap: .round)).rotationEffect(.degrees(-90))
            if size >= 60 { Text("\(counts.percent)%").font(.system(size: size * 0.26, weight: .semibold, design: .rounded)).monospacedDigit() }
        }
        .frame(width: size, height: size)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Progress")
        .accessibilityValue("\(counts.done) of \(counts.total) done, \(counts.percent) percent")
    }
}

public struct CountsLabel: View {
    let counts: Counts
    public init(counts: Counts) { self.counts = counts }
    public var body: some View { Text("\(counts.done)/\(counts.total)").font(.footnote).monospacedDigit().foregroundStyle(.secondary) }
}

public struct DueChip: View {
    let due: String
    let today: String
    public init(due: String, today: String) { self.due = due; self.today = today }
    public var body: some View {
        let n = Iso.dayDiff(today, due) ?? 0
        Label(n < 0 ? "Overdue · \(due)" : n == 0 ? "Due today" : due, systemImage: n < 0 ? "exclamationmark.circle.fill" : "calendar")
            .font(.caption2).foregroundStyle(n < 0 ? Color.red : Color.secondary).labelStyle(.titleAndIcon)
    }
}

public struct SyncPill: View {
    let status: SyncSummary
    public init(status: SyncSummary) { self.status = status }
    public var body: some View {
        HStack(spacing: 5) {
            Image(systemName: status.tone == .busy ? "arrow.triangle.2.circlepath" : status.tone == .ok ? "checkmark.icloud" : "exclamationmark.icloud")
            Text(status.label).font(.caption).lineLimit(1)
        }
        .foregroundStyle(status.tone == .warn ? Color.orange : Color.secondary)
        .accessibilityElement(children: .combine).accessibilityLabel("Sync status: \(status.label)")
    }
}

/// "Ticked 2 tasks in “Frontend”   Undo": shown for a few seconds after a tick.
public struct UndoBar: View {
    let message: String
    let undo: () -> Void
    let dismiss: () -> Void
    public init(message: String, undo: @escaping () -> Void, dismiss: @escaping () -> Void) { self.message = message; self.undo = undo; self.dismiss = dismiss }
    public var body: some View {
        HStack {
            Text(message).font(.callout).lineLimit(2)
            Spacer(minLength: 12)
            Button("Undo", action: undo).bold()
        }
        .padding(.horizontal, 16).padding(.vertical, 12)
        .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 14))
        .shadow(radius: 6, y: 2).padding(.horizontal, 16).padding(.bottom, 8)
        .task(id: message) { try? await Task.sleep(nanoseconds: 6_000_000_000); dismiss() }
        .transition(.move(edge: .bottom).combined(with: .opacity))
        .accessibilityElement(children: .contain)
    }
}


/// A project's priority as exclamation marks: ! low, !! medium, !!! high. Nothing for none.
public struct PriorityMark: View {
    let level: Int
    public init(level: Int) { self.level = level }
    public var body: some View {
        if level > 0 {
            Text(String(repeating: "!", count: min(3, level))).font(.subheadline.weight(.heavy))
                .foregroundStyle(level >= 3 ? Color.red : level == 2 ? Color.orange : Color.secondary)
                .accessibilityLabel(["", "Low priority", "Medium priority", "High priority"][min(3, level)])
        }
    }
}
