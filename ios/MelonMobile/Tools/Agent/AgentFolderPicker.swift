import SwiftUI
import MelonKit

/// The folder a new session runs in: browse the Space's computer one folder at a time, then use the one you're in.
/// `folder` is "" for the Space's own folder, else the path as the Core names it (relative below it, absolute outside).
struct AgentFolderPicker: View {
    let ctx: ToolContext
    @Binding var folder: String
    @Environment(\.dismiss) private var dismiss
    @State private var dir: String
    @State private var dirs: [FsEntry] = []
    @State private var error: String?
    @State private var loading = true

    init(ctx: ToolContext, folder: Binding<String>) {
        self.ctx = ctx
        _folder = folder
        _dir = State(initialValue: folder.wrappedValue)
    }

    var body: some View {
        NavigationStack {
            List {
                Section {
                    Button { goUp() } label: { Label("Up", systemImage: "arrow.up.left") }
                        .disabled(!FsPaths.hasParent(dir))
                }
                Section {
                    ForEach(dirs) { e in
                        Button { dir = FsPaths.folder(e.path) } label: { Label(e.name, systemImage: "folder") }
                    }
                    if loading { ProgressView() }
                    else if let error { Label(error, systemImage: "exclamationmark.triangle").foregroundStyle(.red) }
                    else if dirs.isEmpty { Text("No folders in here").foregroundStyle(.secondary) }
                } header: { Text(dir.isEmpty ? "This Space's folder" : dir).textCase(nil) }
            }
            .navigationTitle("Folder")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Use This Folder") { folder = dir; dismiss() }
                }
            }
            .task(id: dir) { await load() }
        }
    }

    private func load() async {
        loading = true
        error = nil
        do {
            let entries = try await ctx.session.fsTree(spaceId: ctx.spaceId, dir: dir.isEmpty ? "." : dir)
            dirs = entries.filter(\.isDirectory).sorted { $0.name.localizedStandardCompare($1.name) == .orderedAscending }
        } catch {
            dirs = []
            self.error = error.localizedDescription
        }
        loading = false
    }

    private func goUp() {
        if let above = FsPaths.parent(of: dir) { dir = above; return }
        // The Space's own folder: only its computer knows what is above it.
        Task {
            if let up = try? await ctx.session.fsResolve(spaceId: ctx.spaceId, path: ".."), up.isDirectory { dir = up.path }
        }
    }
}
