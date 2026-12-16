import PhotosUI
import SwiftUI
import MelonKit

/// A file pushed over the folder it is listed in.
struct FsFile: Hashable { var path: String }

/// The Space's files, one folder at a time (fs.tree loads lazily per folder). The up arrow goes to the folder above,
/// past the Space's own too, like Files on a computer.
struct FilesToolView: View {
    let ctx: ToolContext
    /// "" = the Space's folder; relative below it, absolute outside it.
    @State private var dir = ""
    @State private var goingUp = false
    @State private var opened: FsFile?
    @State private var started = false

    var body: some View {
        ZStack {
            FolderView(ctx: ctx, dir: dir, show: show, open: { opened = $0 })
                .id(dir)
                .transition(.asymmetric(insertion: .move(edge: goingUp ? .leading : .trailing),
                                        removal: .move(edge: goingUp ? .trailing : .leading)).combined(with: .opacity))
        }
        .navigationDestination(for: FsFile.self) { file in FileEditorView(ctx: ctx, path: file.path).spacesButtonBesideBack() }
        .navigationDestination(item: $opened) { file in FileEditorView(ctx: ctx, path: file.path).spacesButtonBesideBack() }
        .onAppear {
            guard !started else { return }
            started = true
            // The folder the desktop Files tab shows.
            if let d = ctx.tab.toolParam("dir") { dir = FsPaths.folder(d) }
        }
    }

    private func show(_ folder: String, _ up: Bool) {
        guard folder != dir else { return }
        goingUp = up // set on its own, so the folder leaving already knows which way it slides
        Task { @MainActor in withAnimation(.snappy(duration: 0.28)) { dir = folder } }
    }
}

private struct FolderView: View {
    let ctx: ToolContext
    let dir: String
    /// Show another folder (`up`: it slides in as the one above).
    let show: (String, Bool) -> Void
    let open: (FsFile) -> Void
    @State private var found: FsSearchState?
    @State private var searchRun = 0
    @State private var searchId = UUID().uuidString
    @State private var typingPath = false
    @State private var path = ""
    @State private var climbing = false
    @State private var entries: [FsEntry]?
    @State private var error: String?
    @State private var query = ""
    @State private var actions = FileActions()
    @State private var importing = false
    @State private var photoItems: [PhotosPickerItem] = []
    @State private var choosingPhotos = false
    @State private var naming: Naming?
    @State private var name = ""
    @State private var deleting: FsEntry?
    /// Items being deleted right now (a big folder takes a while).
    @State private var removing: Set<String> = []
    @State private var reloadPending = false

    /// The name being typed: a new folder, or an item being renamed.
    enum Naming: Identifiable {
        case newFolder
        case rename(FsEntry)
        var id: String { if case .rename(let e) = self { "rename-\(e.path)" } else { "new-folder" } }
    }

    var body: some View {
        List {
            if searching, let found, !found.hits.isEmpty {
                Section {
                    ForEach(found.hits, id: \.path) { hit in result(hit) }
                } header: {
                    Text(summary(found))
                }
            }
            ForEach(searching ? [] : listed) { e in
                row(e) {
                    HStack(spacing: 12) {
                        if removing.contains(e.path) {
                            ProgressView().frame(width: 22)
                        } else {
                            Image(systemName: FileTypes.symbol(forPath: e.name, isDirectory: e.isDirectory))
                                .foregroundStyle(e.isDirectory ? Color.accentColor : .secondary)
                                .frame(width: 22)
                        }
                        VStack(alignment: .leading, spacing: 1) {
                            Text(e.name).lineLimit(1)
                            if removing.contains(e.path) {
                                Text("Deleting…").font(.caption).foregroundStyle(.secondary)
                            } else if !e.isDirectory, let size = e.size {
                                Text(ByteCountFormatter.string(fromByteCount: Int64(size), countStyle: .file))
                                    .font(.caption).foregroundStyle(.secondary)
                            }
                        }
                        Spacer(minLength: 0)
                        if let g = e.git, g != "clean" {
                            Circle().fill(g == "untracked" || g == "added" ? .green : (g == "deleted" ? .red : .orange)).frame(width: 7, height: 7)
                                .accessibilityLabel(g)
                        }
                    }
                }
                .contextMenu { menu(for: e) }
                .swipeActions {
                    Button("Delete", systemImage: "trash", role: .destructive) { deleting = e }
                }
                .disabled(removing.contains(e.path))
            }
        }
        .overlay {
            if searching { searchOverlay }
            else if entries == nil, error == nil { ProgressView() }
            else if let error { StateView(symbol: "folder.badge.questionmark", title: "Can't Open Folder", message: error, actionTitle: "Try Again") { Task { await load() } } }
            else if listed.isEmpty { ContentUnavailableView("Empty Folder", systemImage: "folder") }
        }
        .searchable(text: $query, prompt: "Search \(title)")
        .textInputAutocapitalization(.never)
        .autocorrectionDisabled()
        .task(id: "\(searchRun) \(query)") { await search() }
        .onDisappear { let id = searchId; Task { await ctx.session.searchStop(spaceId: ctx.spaceId, id: id) } }
        .refreshable { Haptics.tap(); await load() }
        .navigationTitle(title)
        .navigationBarTitleDisplayMode(.inline)
        .toolbarTitleMenu {
            Button("Go to Folder…", systemImage: "arrow.turn.down.right") { path = ""; typingPath = true }
            Button("Copy Path", systemImage: "doc.on.doc") { UIPasteboard.general.string = dir.isEmpty ? "." : dir }
        }
        .alert("Go to Folder", isPresented: $typingPath) {
            TextField("../docs, src/lib or /full/path", text: $path)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
            Button("Cancel", role: .cancel) {}
            Button("Go") { Task { await go(path) } }
        } message: {
            Text("A full path, or one from this folder.")
        }
        .toolbar {
            // Beside the Spaces button, where a back arrow would be.
            ToolbarItem(placement: .topBarLeading) {
                Button { Task { await up() } } label: { Image(systemName: "arrow.up") }
                    .disabled(!FsPaths.hasParent(dir) || climbing)
                    .accessibilityLabel("Up one folder")
            }
            ToolbarItem(placement: .primaryAction) {
                Menu {
                    Button("Upload from Files", systemImage: "folder") { importing = true }
                    Button("Upload Photos or Videos", systemImage: "photo.on.rectangle") { choosingPhotos = true }
                    Divider()
                    Button("New Folder", systemImage: "folder.badge.plus") { name = ""; naming = .newFolder }
                } label: {
                    Image(systemName: "plus")
                }
                .disabled(actions.transfer != nil || entries == nil)
                .accessibilityLabel("Add")
            }
        }
        .fileImporter(isPresented: $importing, allowedContentTypes: [.item], allowsMultipleSelection: true) { result in
            if case .success(let urls) = result { actions.upload(urls, into: dir, taken: taken, ctx: ctx, scoped: true) }
            else if case .failure(let e) = result { actions.message = e.localizedDescription }
        }
        .photosPicker(isPresented: $choosingPhotos, selection: $photoItems, matching: .any(of: [.images, .videos]),
                      preferredItemEncoding: .current)
        .onChange(of: photoItems) { _, items in
            guard !items.isEmpty else { return }
            photoItems = []
            Task { await uploadPhotos(items) }
        }
        .alert(namingTitle, isPresented: Binding(get: { naming != nil }, set: { if !$0 { naming = nil } })) {
            TextField("Name", text: $name)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
            Button("Cancel", role: .cancel) { naming = nil }
            Button(namingAction) { let n = naming; naming = nil; if let n { Task { await commit(n) } } }
                .disabled(!validName)
        }
        .confirmationDialog(deleting.map { "Delete “\($0.name)”?" } ?? "", isPresented: Binding(get: { deleting != nil }, set: { if !$0 { deleting = nil } }),
                            titleVisibility: .visible, presenting: deleting) { e in
            Button("Delete", role: .destructive) { Task { await delete(e) } }
            Button("Cancel", role: .cancel) {}
        } message: { e in
            Text(e.isDirectory ? "The folder and everything in it are deleted on \(ctx.computer)." : "The file is deleted on \(ctx.computer).")
        }
        .fileActions(actions)
        .onChange(of: actions.changed) { Task { await load() } }
        .task { await load() }
        .task { await listen() }
    }

    private var searching: Bool { !query.trimmingCharacters(in: .whitespaces).isEmpty }

    private var title: String {
        if dir.isEmpty { return ctx.tab.shownTitle }
        return dir == "/" ? "/" : (dir as NSString).lastPathComponent
    }

    /// A folder changes what is shown; a file is pushed over it.
    @ViewBuilder private func row<Label: View>(_ e: FsEntry, @ViewBuilder label: () -> Label) -> some View {
        if e.isDirectory {
            Button { query = ""; show(FsPaths.folder(e.path), false) } label: {
                HStack {
                    label()
                    Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle(.tertiary)
                }
                .contentShape(.rect)
            }
            .tint(.primary)
        } else {
            NavigationLink(value: FsFile(path: e.path), label: label)
        }
    }

    private func result(_ hit: FsSearchState.Hit) -> some View {
        let name = (hit.path as NSString).lastPathComponent
        let e = FsEntry(path: hit.path, name: name, kind: hit.kind)
        var inside = (hit.path as NSString).deletingLastPathComponent
        if !dir.isEmpty, inside == dir { inside = "" }
        else if !dir.isEmpty, inside.hasPrefix(dir + "/") { inside = String(inside.dropFirst(dir.count + 1)) }
        return row(e) {
            HStack(spacing: 12) {
                Image(systemName: FileTypes.symbol(forPath: name, isDirectory: e.isDirectory))
                    .foregroundStyle(e.isDirectory ? Color.accentColor : .secondary)
                    .frame(width: 22)
                VStack(alignment: .leading, spacing: 1) {
                    Text(name).lineLimit(1)
                    if !inside.isEmpty {
                        Text(inside).font(.caption).foregroundStyle(.secondary).lineLimit(1).truncationMode(.head)
                    }
                }
                Spacer(minLength: 0)
            }
        }
        .contextMenu { menu(for: e) }
    }

    private func summary(_ f: FsSearchState) -> String {
        let matches = f.total == 1 ? "1 match" : "\(f.total.formatted()) matches"
        let shown = f.total > f.hits.count ? "Best \(f.hits.count) of \(matches)" : matches
        if !f.done { return "\(shown) · still searching…" }
        if let e = f.error { return "\(shown) · \(e)" }
        return f.truncated ? "\(shown) · too many files to search them all" : shown
    }

    @ViewBuilder private var searchOverlay: some View {
        if let f = found, f.done, f.hits.isEmpty {
            if let e = f.error { ContentUnavailableView("Couldn't Search", systemImage: "exclamationmark.triangle", description: Text(e)) }
            else { ContentUnavailableView.search(text: query) }
        } else if found?.hits.isEmpty != false {
            ProgressView(found.map { "Searching… \($0.scanned.formatted()) items" } ?? "Searching…")
        }
    }

    /// Ask for results until the computer has looked everywhere; a new query or leaving the folder ends the asking.
    private func search() async {
        let q = query.trimmingCharacters(in: .whitespaces)
        guard !q.isEmpty else {
            if found != nil { found = nil; await ctx.session.searchStop(spaceId: ctx.spaceId, id: searchId) }
            return
        }
        do {
            try await Task.sleep(for: .milliseconds(150))
            while !Task.isCancelled {
                let r = try await ctx.session.searchFind(spaceId: ctx.spaceId, dir: dir, query: q, id: searchId)
                guard !Task.isCancelled else { return }
                found = r
                if r.done { return }
            }
        } catch {
            guard !Task.isCancelled else { return }
            found = FsSearchState(failed: explain(error))
        }
    }

    private func up() async {
        if let above = FsPaths.parent(of: dir) { show(above, true); return }
        // Above the Space's folder: only its computer knows what that is.
        climbing = true
        defer { climbing = false }
        do {
            guard let to = try await ctx.session.fsResolve(spaceId: ctx.spaceId, path: ".."), !to.path.isEmpty else { return }
            show(to.path, true)
        } catch {
            actions.message = explain(error)
        }
    }

    private func go(_ typed: String) async {
        guard let target = FsPaths.resolve(typed, from: dir) else { return }
        do {
            guard let to = try await ctx.session.fsResolve(spaceId: ctx.spaceId, path: target.isEmpty ? "." : target) else {
                actions.message = "There's nothing at “\(typed)” on \(ctx.computer)."
                return
            }
            query = ""
            if to.isDirectory { show(to.path, false) }
            else {
                show(FsPaths.parent(of: to.path) ?? "", false)
                open(FsFile(path: to.path))
            }
        } catch {
            actions.message = explain(error)
        }
    }

    /// The computer's refusals, in words.
    private func explain(_ error: Error) -> String {
        let text = error.localizedDescription
        if text.contains("escapes Space folder") { return "This phone can only see the Space's own folder on \(ctx.computer)." }
        if text.contains("no handler for method") { return "Update Melon on \(ctx.computer) to do this." }
        return text
    }

    @ViewBuilder private func menu(for e: FsEntry) -> some View {
        if !e.isDirectory {
            Button("Save to Files", systemImage: "square.and.arrow.down") { actions.perform(.saveToFiles, path: e.path, ctx: ctx) }
            if FileTypes.kind(forPath: e.name)?.savesToPhotos == true {
                Button("Save to Photos", systemImage: "photo.badge.plus") { actions.perform(.saveToPhotos, path: e.path, ctx: ctx) }
            }
            Button("Share…", systemImage: "square.and.arrow.up") { actions.perform(.share, path: e.path, ctx: ctx) }
            Divider()
        }
        Button("Copy Path", systemImage: "doc.on.doc") { UIPasteboard.general.string = e.path }
        Button("Rename…", systemImage: "pencil") { name = e.name; naming = .rename(e) }
        Divider()
        Button("Delete", systemImage: "trash", role: .destructive) { deleting = e }
    }

    private var namingTitle: String {
        if case .rename(let e) = naming { return "Rename “\(e.name)”" }
        return "New Folder"
    }

    private var namingAction: String { if case .rename = naming { "Rename" } else { "Create" } }

    private var validName: Bool {
        let n = name.trimmingCharacters(in: .whitespaces)
        return !n.isEmpty && n != "." && n != ".." && !n.contains("/")
    }

    /// Names in this folder, for uploads to pick a free one.
    private var taken: Set<String> { Set((entries ?? []).map(\.name)) }

    private func child(_ n: String) -> String { dir.isEmpty ? n : dir.hasSuffix("/") ? dir + n : "\(dir)/\(n)" }

    private func commit(_ n: Naming) async {
        let newName = name.trimmingCharacters(in: .whitespaces)
        do {
            switch n {
            case .newFolder:
                _ = try await ctx.session.call("fs.mkdir", ["spaceId": .string(ctx.spaceId), "path": .string(child(newName))])
            case .rename(let e):
                guard newName != e.name else { return }
                let to = ((e.path as NSString).deletingLastPathComponent as NSString).appendingPathComponent(newName)
                _ = try await ctx.session.call("fs.rename", ["spaceId": .string(ctx.spaceId), "from": .string(e.path), "to": .string(to)])
            }
            Haptics.success()
            if searching { searchAgain() }
            await load()
        } catch {
            actions.message = error.localizedDescription
        }
    }

    private func delete(_ e: FsEntry) async {
        guard removing.insert(e.path).inserted else { return }
        defer { removing.remove(e.path) }
        do {
            _ = try await ctx.session.call("fs.delete", ["spaceId": .string(ctx.spaceId), "path": .string(e.path)])
            entries?.removeAll { $0.path == e.path }
            if searching { found?.hits.removeAll { $0.path == e.path }; searchAgain() }
            await load()
        } catch {
            actions.message = "Couldn't delete \(e.name): \(error.localizedDescription)"
            await load() // part of a folder may be gone
        }
    }

    private func searchAgain() {
        searchId = UUID().uuidString
        searchRun += 1
    }

    /// Photos and videos copied out of the library (original names), then uploaded together.
    private func uploadPhotos(_ items: [PhotosPickerItem]) async {
        var files: [URL] = []
        for item in items {
            do {
                if let m = try await item.loadTransferable(type: PickedMedia.self) { files.append(m.url) }
            } catch {
                actions.message = error.localizedDescription
            }
        }
        actions.upload(files, into: dir, taken: taken, ctx: ctx, cleanup: true)
    }

    private var listed: [FsEntry] {
        (entries ?? []).sorted { a, b in
            a.isDirectory != b.isDirectory ? a.isDirectory : a.name.localizedStandardCompare(b.name) == .orderedAscending
        }
    }

    private func load() async {
        do { entries = try await ctx.session.fsTree(spaceId: ctx.spaceId, dir: dir); error = nil }
        catch { self.error = error.localizedDescription }
    }

    /// Refetch when something inside this folder is added, removed or changed.
    private func listen() async {
        for await e in ctx.session.events() {
            if e.name == "melon.resync" { await load(); continue }
            guard e.name == "fs.changed", e.payload["spaceId"]?.string == ctx.spaceId,
                  let path = e.payload["event"]?["path"]?.string else { continue }
            let parent = (path as NSString).deletingLastPathComponent
            // Several changes close together (a build, a checkout) are one reload.
            if parent == dir || (dir.isEmpty && parent == "."), !reloadPending {
                reloadPending = true
                Task {
                    try? await Task.sleep(for: .milliseconds(250))
                    reloadPending = false
                    await load()
                }
            }
        }
    }
}
