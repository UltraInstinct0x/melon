import SwiftUI
import UniformTypeIdentifiers
import MelonKit

/// Long-press and drag to reorder a synced Space's rows (Favorites, the Pinned section and its folders, Today). A row
/// only moves among its own group; the new place is written as `order` values (`SidebarMove`), so the computers follow.
@Observable @MainActor
final class SidebarDragState {
    struct Row: Equatable {
        var spaceId: String
        var group: SidebarMove.Group
        var id: String
    }
    /// Where the dragged row would land: before or after this row.
    struct Mark: Equatable {
        var row: Row
        var after: Bool
    }
    /// The row picked up last (kept after a cancelled drag; the next one replaces it).
    @ObservationIgnored var dragged: Row?
    var mark: Mark?
}

extension AppModel {
    /// Moves a sidebar row before (or after) another of its group.
    func moveRow(_ moving: String, to target: String, after: Bool, group: SidebarMove.Group, spaceId: String) {
        let rows = DrawerSections.build(directory: directory, spaceId: spaceId).rows(in: group)
        let changes = SidebarMove.changes(rows: rows, moving: moving, target: target, after: after)
        guard !changes.isEmpty else { return }
        withAnimation(.snappy) { directory.reorder(spaceId: spaceId, changes) }
        Haptics.success()
    }
}

extension View {
    /// The row can be picked up, and other rows of its group dropped before or after it. `draggable` false: a drop
    /// place only (a folder). `horizontal`: the group is laid out sideways (the Favorites grid). Without a `state`
    /// (the strip outside a sidebar) nothing moves.
    @ViewBuilder
    func sidebarReorder(_ state: SidebarDragState?, id: String, group: SidebarMove.Group, spaceId: String,
                        draggable: Bool = true, horizontal: Bool = false) -> some View {
        if let state {
            modifier(SidebarReorderModifier(state: state, row: .init(spaceId: spaceId, group: group, id: id),
                                            draggable: draggable, horizontal: horizontal))
        } else {
            self
        }
    }
}

/// Only Melon's own rows are accepted, never text or links dragged in from elsewhere.
private let sidebarRowType = UTType(importedAs: "surf.melon.sidebar-row")

private struct SidebarReorderModifier: ViewModifier {
    let state: SidebarDragState
    let row: SidebarDragState.Row
    let draggable: Bool
    let horizontal: Bool
    @Environment(AppModel.self) private var model
    @Environment(\.sidebarFolders) private var folders
    @State private var size = CGSize.zero

    /// A kept copy of a Space takes no edits.
    private var editable: Bool { model.directory.space(id: row.spaceId)?.isDetached == false }

    func body(content: Content) -> some View {
        content
            .onGeometryChange(for: CGSize.self) { $0.size } action: { size = $0 }
            .environment(\.sidebarDragItem, dragItem)
            // Only a folder's row isn't draggable: what it holds is inside it.
            .environment(\.sidebarFolders, draggable ? folders : [row] + folders)
            .onDrop(of: [sidebarRowType], delegate: RowDrop(state: state, row: row, folders: folders, size: size, horizontal: horizontal,
                                                          model: model))
            .overlay(alignment: edge) {
                if state.mark?.row == row {
                    Capsule()
                        .fill(model.theme(for: row.spaceId).accent)
                        .frame(width: horizontal ? 3 : nil, height: horizontal ? nil : 3)
                        .offset(x: horizontal ? nudge * 5 : 0, y: horizontal ? 0 : nudge * 1.5)
                        .allowsHitTesting(false)
                        .accessibilityHidden(true)
                }
            }
            // The landing place opens up (the row it lands beside moves away) instead of only drawing a line.
            .padding(horizontal ? (after ? .trailing : .leading) : (after ? .bottom : .top), state.mark?.row == row ? 18 : 0)
            .animation(.snappy(duration: 0.2), value: state.mark)
            .accessibilityActions {
                if draggable && editable {
                    Button("Move Up") { step(-1) }
                    Button("Move Down") { step(1) }
                }
            }
    }

    private func pickUp() -> NSItemProvider {
        state.dragged = row
        Haptics.tap()
        let item = NSItemProvider()
        let data = Data(row.id.utf8)
        item.registerDataRepresentation(forTypeIdentifier: sidebarRowType.identifier, visibility: .ownProcess) { done in
            done(data, nil)
            return nil
        }
        return item
    }

    private var dragItem: (@MainActor () -> NSItemProvider)? {
        guard draggable && editable else { return nil }
        return { pickUp() }
    }

    private var after: Bool { state.mark?.after == true }
    private var nudge: CGFloat { after ? 1 : -1 }
    private var edge: Alignment { horizontal ? (after ? .trailing : .leading) : (after ? .bottom : .top) }

    private func step(_ offset: Int) {
        let rows = DrawerSections.build(directory: model.directory, spaceId: row.spaceId).rows(in: row.group)
        guard let i = rows.firstIndex(where: { $0.id == row.id }), rows.indices.contains(i + offset) else { return }
        model.moveRow(row.id, to: rows[i + offset].id, after: offset > 0, group: row.group, spaceId: row.spaceId)
    }
}

extension EnvironmentValues {
    /// Picks up the row this view draws (set by `sidebarReorder`).
    @Entry fileprivate var sidebarDragItem: (@MainActor () -> NSItemProvider)? = nil
    /// The folder rows this view sits inside, innermost first.
    @Entry fileprivate var sidebarFolders: [SidebarDragState.Row] = []
}

extension View {
    /// Where the drag starts: the row's own button, before its `contextMenu`. The system only turns a long press that
    /// opened a menu into a drag when both sit on the same view.
    func sidebarDragSource() -> some View { modifier(SidebarDragSource()) }
}

private struct SidebarDragSource: ViewModifier {
    @Environment(\.sidebarDragItem) private var item
    @Environment(\.colorScheme) private var scheme
    @State private var size = CGSize.zero

    func body(content: Content) -> some View {
        if let item {
            content
                .onGeometryChange(for: CGSize.self) { $0.size } action: { size = $0 }
                .onDrag { item() } preview: { lifted(content) }
        } else {
            content
        }
    }

    /// What follows the finger: the row itself on a raised glass card with a soft shadow, not the system's small
    /// placeholder copy. The row keeps its own width and height.
    private func lifted(_ content: Content) -> some View {
        content
            .frame(width: size.width > 0 ? size.width : nil, height: size.height > 0 ? size.height : nil)
            .padding(6)
            .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous)
                .strokeBorder(Color.primary.opacity(scheme == .dark ? 0.14 : 0.08), lineWidth: 0.5))
            .shadow(color: .black.opacity(0.28), radius: 14, y: 8)
            .padding(14)   // room for the shadow inside the preview's bounds
            .contentShape(.dragPreview, RoundedRectangle(cornerRadius: 14, style: .continuous))
    }
}

private struct RowDrop: DropDelegate {
    let state: SidebarDragState
    let row: SidebarDragState.Row
    let folders: [SidebarDragState.Row]
    let size: CGSize
    let horizontal: Bool
    let model: AppModel

    /// Where the dragged row would land from here: beside this row when they share a group, or after the folder around
    /// this row when the dragged one is from that folder's group.
    private func landing(_ info: DropInfo) -> SidebarDragState.Mark? {
        guard info.hasItemsConforming(to: [sidebarRowType]), let d = state.dragged, d.spaceId == row.spaceId else { return nil }
        if d.group == row.group {
            let after = horizontal ? info.location.x > size.width / 2 : info.location.y > size.height / 2
            return d.id == row.id ? nil : .init(row: row, after: after)
        }
        if let folder = folders.first(where: { $0.group == d.group }) { return .init(row: folder, after: true) }
        // Another section: a web tab dropped on a row of Favorites, Pinned or Today moves into that section.
        guard Self.movableWebTab(d.id, model: model), row.id.hasPrefix("tab-") else { return nil }
        switch row.group {
        case .favorites, .today, .pinned(folderId: nil): break
        default: return nil
        }
        let after = horizontal ? info.location.x > size.width / 2 : info.location.y > size.height / 2
        return .init(row: row, after: after)
    }

    private static func movableWebTab(_ rowId: String, model: AppModel) -> Bool {
        guard rowId.hasPrefix("tab-") else { return false }
        return model.directory.tab(id: String(rowId.dropFirst(4)))?.webURL != nil
    }

    func validateDrop(info: DropInfo) -> Bool { landing(info) != nil }

    func dropUpdated(info: DropInfo) -> DropProposal? {
        guard let mark = landing(info) else { return nil }
        if state.mark != mark { state.mark = mark; Haptics.select() }
        return DropProposal(operation: .move)
    }

    func dropExited(info: DropInfo) {
        if let marked = state.mark?.row, marked == row || folders.contains(marked) { state.mark = nil }
    }

    func performDrop(info: DropInfo) -> Bool {
        defer { state.mark = nil; state.dragged = nil }
        guard let mark = landing(info), let d = state.dragged else { return false }
        if d.group != mark.row.group, !mark.row.id.hasPrefix("folder-") {
            let placement: SidebarPlacement = switch mark.row.group {
            case .favorites: .favorite
            case .today: .today
            default: .pinned
            }
            model.directory.setPlacement(id: String(d.id.dropFirst(4)), placement)
        }
        model.moveRow(d.id, to: mark.row.id, after: mark.after, group: mark.row.group, spaceId: mark.row.spaceId)
        return true
    }
}
