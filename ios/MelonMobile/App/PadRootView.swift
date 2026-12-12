import SwiftUI
import MelonKit

private struct PadLayoutKey: EnvironmentKey { static let defaultValue = false }
extension EnvironmentValues {
    /// The iPad layout is on (regular-width window): a sidebar and a top toolbar instead of the drawer and bottom bar.
    var padLayout: Bool {
        get { self[PadLayoutKey.self] }
        set { self[PadLayoutKey.self] = newValue }
    }
}

/// The iPad's window, laid out like the Mac's: the Space's own background edge to edge with the sidebar flat on it (the
/// Space's tabs, its icons along the foot), the browser toolbar on the same background, and the page or tool as a rounded
/// card below it. In a window too narrow to share (portrait) the sidebar floats over the page instead.
/// The sidebar toggles from the toolbar, ⌃⌘S, or a swipe in from the left edge; its edge drags to resize it.
struct PadRootView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.colorScheme) private var systemScheme
    @Environment(\.accessibilityReduceTransparency) private var reduceTransparency
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var widthAtDragStart: CGFloat?
    /// The window is narrow (portrait, or a small Stage Manager window): the sidebar overlays the page.
    @State private var floating = false

    private static let gap: CGFloat = 8
    private static let minWidth: CGFloat = 240
    private static let maxWidth: CGFloat = 440
    /// Windows narrower than this overlay the sidebar rather than sharing the width.
    private static let sideBySide: CGFloat = 900

    var body: some View {
        let theme = (model.isPrivateSelected ? SpaceTheme.privateBrowsing : model.theme(for: model.selectedSpaceId, system: systemScheme))
            .effective(reduceTransparency: reduceTransparency)
        GeometryReader { geo in
            ZStack(alignment: .leading) {
                SpaceBackgroundView(theme: theme)
                    .id(model.selectedSpaceId)
                    .transition(.opacity)
                    .ignoresSafeArea()
                HStack(spacing: 0) {
                    if model.padSidebarVisible, !floating {
                        PadSidebar(theme: theme)
                            .frame(width: model.padSidebarWidth)
                            .transition(reduceMotion ? .opacity : .move(edge: .leading).combined(with: .opacity))
                        resizeHandle
                    }
                    PadContent(theme: theme, floating: floating)
                        .padding(.leading, model.padSidebarVisible && !floating ? 0 : Self.gap)
                }
                if floating, model.padSidebarVisible {
                    Color.black.opacity(0.28).ignoresSafeArea()
                        .onTapGesture { withAnimation { model.padSidebarVisible = false } }
                        .transition(.opacity)
                        .accessibilityLabel("Close sidebar")
                        .accessibilityAddTraits(.isButton)
                    PadSidebar(theme: theme, floating: true)
                        .frame(width: min(model.padSidebarWidth + 20, geo.size.width - 60))
                        .padding(Self.gap)
                        .transition(reduceMotion ? .opacity : .move(edge: .leading))
                }
                if !model.padSidebarVisible { edgeSwipe }
            }
            .onChange(of: geo.size.width, initial: true) { old, width in
                let narrow = width < Self.sideBySide
                guard narrow != floating || old == width else { return }
                floating = narrow
                // The sidebar opens with the window wide, and stays out of the way of a narrow one.
                model.padSidebarVisible = !narrow
            }
            .onChange(of: model.route) { _, _ in
                if floating, model.padSidebarVisible { withAnimation { model.padSidebarVisible = false } }
            }
            .onChange(of: model.spaceIds, initial: true) { _, ids in
                if !ids.contains(model.selectedSpaceId), let first = ids.first { model.selectedSpaceId = first }
            }
        }
        .animation(reduceMotion ? .easeInOut(duration: 0.2) : .spring(response: 0.42, dampingFraction: 0.88), value: model.padSidebarVisible)
        .animation(reduceMotion ? nil : .easeInOut(duration: 0.3), value: model.selectedSpaceId)
    }

    /// The strip between sidebar and page: drag it to resize it (past the narrowest width it goes away).
    private var resizeHandle: some View {
        Color.clear
            .frame(width: Self.gap + 2)
            .contentShape(.rect)
            .hoverEffect(.highlight)
            .gesture(
                DragGesture(minimumDistance: 1, coordinateSpace: .global)
                    .onChanged { v in
                        let start = widthAtDragStart ?? model.padSidebarWidth
                        widthAtDragStart = start
                        model.padSidebarWidth = min(Self.maxWidth, max(Self.minWidth - 40, start + v.translation.width))
                    }
                    .onEnded { _ in
                        let start = widthAtDragStart ?? 280
                        widthAtDragStart = nil
                        if model.padSidebarWidth < Self.minWidth - 25 {
                            Haptics.tap()
                            model.padSidebarWidth = start
                            withAnimation { model.padSidebarVisible = false }
                        } else {
                            model.padSidebarWidth = max(Self.minWidth, model.padSidebarWidth)
                        }
                    }
            )
            .onTapGesture(count: 2) { model.padSidebarWidth = 280 }
            .accessibilityLabel("Resize sidebar")
            .accessibilityAdjustableAction { direction in
                model.padSidebarWidth = min(Self.maxWidth, max(Self.minWidth, model.padSidebarWidth + (direction == .increment ? 30 : -30)))
            }
    }

    /// A swipe in from the left edge brings the sidebar back.
    private var edgeSwipe: some View {
        Color.clear
            .frame(width: 24)
            .contentShape(.rect)
            .gesture(
                DragGesture(minimumDistance: 12)
                    .onEnded { v in
                        if v.translation.width > 40, abs(v.translation.height) < v.translation.width {
                            Haptics.tap()
                            withAnimation { model.padSidebarVisible = true }
                        }
                    }
            )
            .ignoresSafeArea()
            .accessibilityHidden(true)
    }
}

// MARK: - Sidebar

/// The sidebar, flat on the Space's background as the Mac draws it: the toggle at its top, then the Space's favorites,
/// name and tabs (the drawer's page), and the Spaces' icons along the foot. Floating over the page it gets a glass backing.
private struct PadSidebar: View {
    var theme: SpaceTheme
    var floating = false
    @Environment(AppModel.self) private var model
    @Environment(\.accessibilityReduceTransparency) private var reduceTransparency

    private let shape = RoundedRectangle(cornerRadius: 28, style: .continuous)

    var body: some View {
        VStack(spacing: 0) {
            HStack {
                Spacer()
                Button { model.showDrawer() } label: {
                    Image(systemName: "sidebar.left")
                        .font(.body.weight(.regular))
                        .foregroundStyle(.secondary)
                        .frame(width: 40, height: 36)
                        .contentShape(.rect(cornerRadius: 10))
                }
                .buttonStyle(.plain)
                .hoverEffect(.highlight)
                .accessibilityLabel("Hide sidebar")
                .padding(.trailing, 6)
            }
            .padding(.top, 4)
            DrawerView()
        }
        .environment(\.colorScheme, theme.colorScheme)
        .background {
            if floating {
                if reduceTransparency {
                    SpaceBackgroundView.surface(theme.effective(reduceTransparency: true))
                } else {
                    Color.clear
                        .glassEffect(.regular.tint(SpaceBackgroundView.glassTint(theme)), in: shape)
                        .environment(\.colorScheme, theme.glassScheme)
                }
            }
        }
        .clipShape(floating ? AnyShape(shape) : AnyShape(Rectangle()))
        .shadow(color: .black.opacity(floating ? 0.3 : 0), radius: 24, y: 6)
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Sidebar")
    }
}

// MARK: - Content

/// The toolbar and, under it, the page or tool as a rounded card.
private struct PadContent: View {
    var theme: SpaceTheme
    var floating: Bool
    @Environment(AppModel.self) private var model
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    private let shape = RoundedRectangle(cornerRadius: 14, style: .continuous)

    /// The focused pane's share of the width when split.
    @State private var fraction: CGFloat = 0.5
    @State private var fractionAtDragStart: CGFloat?

    var body: some View {
        VStack(spacing: 0) {
            PadToolbar(page: model.currentPage, theme: theme)
                .environment(\.colorScheme, theme.colorScheme)
            ZStack {
                if model.padSplitOn { splitPanes } else { pane(model.route, focused: true) }
                // With a page in view the address field is a panel over the panes; with none it is that pane's own screen.
                if model.route != nil, model.isAddressEntryActive {
                    AddressEntryView()
                        .transition(reduceMotion ? .opacity : .opacity.combined(with: .scale(scale: 0.98)))
                        .zIndex(1)
                }
            }
            .padding([.trailing, .bottom], 8)
        }
        .animation(.easeInOut(duration: 0.2), value: model.route)
        .animation(reduceMotion ? .easeInOut(duration: 0.15) : .spring(response: 0.36, dampingFraction: 0.86), value: model.isAddressEntryActive)
        .animation(reduceMotion ? .easeInOut(duration: 0.2) : .spring(response: 0.4, dampingFraction: 0.88), value: model.padSplitOn)
    }

    // MARK: Split

    /// Two cards side by side with a draggable gap between them; the focused one has the Space's accent around it.
    private var splitPanes: some View {
        GeometryReader { geo in
            let gap: CGFloat = 12
            let usable = geo.size.width - gap
            let focusedW = usable * fraction
            let left = model.padFocusIsLeft
            HStack(spacing: 0) {
                pane(left ? model.route : model.padOther, focused: left)
                    .frame(width: left ? focusedW : usable - focusedW)
                divider(usable: usable)
                    .frame(width: gap)
                pane(left ? model.padOther : model.route, focused: !left)
                    .frame(width: left ? usable - focusedW : focusedW)
            }
        }
    }

    private func divider(usable: CGFloat) -> some View {
        Color.clear
            .contentShape(.rect)
            .overlay { Capsule().fill(.secondary.opacity(0.5)).frame(width: 4, height: 40) }
            .hoverEffect(.highlight)
            .gesture(
                DragGesture(minimumDistance: 1, coordinateSpace: .global)
                    .onChanged { v in
                        let start = fractionAtDragStart ?? fraction
                        fractionAtDragStart = start
                        let dx = v.translation.width / usable * (model.padFocusIsLeft ? 1 : -1)
                        fraction = min(0.75, max(0.25, start + dx))
                    }
                    .onEnded { _ in fractionAtDragStart = nil }
            )
            .onTapGesture(count: 2) { withAnimation { fraction = 0.5 } }
            .accessibilityLabel("Resize panes")
            .accessibilityAdjustableAction { d in fraction = min(0.75, max(0.25, fraction + (d == .increment ? 0.05 : -0.05))) }
    }

    /// One pane: a page, a tool or Notes on a card. Split, it has a title strip with a close button, and the pane that
    /// isn't focused takes a tap to become it.
    @ViewBuilder private func pane(_ route: Route?, focused: Bool) -> some View {
        let split = model.padSplitOn
        VStack(spacing: 0) {
            if split { paneHeader(route, focused: focused) }
            ZStack {
                Color(uiColor: .systemBackground)
                switch route {
                case .web(let ref)?: BrowserScreen(ref: ref).id(ref).transition(.opacity)
                case .tool(let tabId)?: ToolScreen(tabId: tabId).id(tabId).transition(.opacity)
                case .notes(let spaceId)?: NotesScreen(spaceId: spaceId).id(spaceId).transition(.opacity)
                case nil:
                    if focused { AddressEntryView() } else { emptyPane }
                }
                if split, !focused {
                    // A tap (not a scroll or a link) makes this the focused pane.
                    Color.black.opacity(0.001).contentShape(.rect).onTapGesture { model.focusOtherPane() }
                        .accessibilityLabel("Focus this pane").accessibilityAddTraits(.isButton)
                }
            }
        }
        .clipShape(shape)
        .overlay {
            shape.strokeBorder(split && focused ? theme.accent.opacity(0.9) : .primary.opacity(0.08), lineWidth: split && focused ? 1.5 : 0.5)
        }
    }

    private var emptyPane: some View {
        ContentUnavailableView {
            Label("Empty pane", systemImage: "rectangle.dashed")
        } description: {
            Text("Tap this pane, then choose a tab in the sidebar or search.")
        }
    }

    private func paneHeader(_ route: Route?, focused: Bool) -> some View {
        HStack(spacing: 8) {
            Text(paneTitle(route)).font(.footnote.weight(.medium)).lineLimit(1)
                .foregroundStyle(focused ? .primary : .secondary)
            Spacer(minLength: 0)
            Button { model.closePadSplit() } label: {
                Image(systemName: "xmark").font(.caption.weight(.semibold)).foregroundStyle(.secondary)
                    .frame(width: 28, height: 24).contentShape(.rect)
            }
            .buttonStyle(.plain)
            .hoverEffect(.highlight)
            .accessibilityLabel("Close split view")
        }
        .padding(.horizontal, 12)
        .frame(height: 28)
        .background(Color(uiColor: .secondarySystemBackground))
    }

    private func paneTitle(_ route: Route?) -> String {
        switch route {
        case .web(let ref)?: let t = model.title(for: ref); return t.isEmpty ? (model.page(for: ref).displayHost) : t
        case .tool(let id)?: return model.directory.tab(id: id).map { model.shownTitle($0) } ?? "Tab"
        case .notes?: return "Notes"
        case nil: return "New Tab"
        }
    }
}

/// The browser toolbar, on the window's own background like the Mac's: sidebar (while it is away), back, forward, reload,
/// the address on a quiet plate (tap to search; the load fills it), then share, page options and a new tab.
private struct PadToolbar: View {
    var page: WebPage?
    var theme: SpaceTheme
    @Environment(AppModel.self) private var model

    var body: some View {
        HStack(spacing: 2) {
            if !model.padSidebarVisible {
                button("sidebar.left", "Show sidebar") { model.showDrawer() }
            }
            if let page {
                button("chevron.backward", "Back", enabled: page.canGoBack) { page.goBack() }
                button("chevron.forward", "Forward", enabled: page.canGoForward) { page.goForward() }
                button(page.isLoading ? "xmark" : "arrow.clockwise", page.isLoading ? "Stop" : "Reload") {
                    page.isLoading ? page.stop() : page.reload()
                }
            }
            addressPlate
                .padding(.horizontal, 8)
            if let page, let url = page.url {
                ShareLink(item: url) { glyph("square.and.arrow.up") }
                    .buttonStyle(.plain).hoverEffect(.highlight).accessibilityLabel("Share")
                button("slider.horizontal.3", "Page options") { model.sheet = .pageOptions }
            }
            button(model.padSplitOn ? "rectangle.split.2x1.fill" : "rectangle.split.2x1", model.padSplitOn ? "Close split view" : "Split view") {
                model.togglePadSplit()
            }
            button("plus", "New tab") { model.newTabPanel() }
        }
        .padding(.horizontal, 8)
        .frame(height: 48)
        .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
    }

    private func glyph(_ name: String) -> some View {
        Image(systemName: name)
            .font(.body.weight(.regular))
            .foregroundStyle(.secondary)
            .frame(width: 40, height: 36)
            .contentShape(.rect(cornerRadius: 10))
    }

    private func button(_ symbol: String, _ label: String, enabled: Bool = true, action: @escaping () -> Void) -> some View {
        Button(action: action) { glyph(symbol).opacity(enabled ? 1 : 0.4) }
            .buttonStyle(.plain)
            .disabled(!enabled)
            .hoverEffect(.highlight)
            .accessibilityLabel(label)
    }

    @ViewBuilder private var addressPlate: some View {
        let host = page.map { $0.blockedHostLocalURL != nil ? URLInput.display($0.url) : $0.displayHost } ?? ""
        Button { model.showSearch(newTab: page == nil) } label: {
            HStack(spacing: 6) {
                if page?.ref.isPrivate == true {
                    Image(systemName: "eye.slash").font(.caption.weight(.semibold))
                } else if page?.url?.scheme == "https" {
                    Image(systemName: "lock.fill").font(.caption2).foregroundStyle(.secondary)
                }
                Text(host.isEmpty ? "Search or enter address" : host)
                    .font(.callout.weight(.medium))
                    .lineLimit(1)
                    .foregroundStyle(host.isEmpty ? .secondary : .primary)
            }
            .frame(maxWidth: .infinity, minHeight: 36)
            .contentShape(.rect(cornerRadius: 10))
        }
        .buttonStyle(.plain)
        .background {
            RoundedRectangle(cornerRadius: 10, style: .continuous).fill(.primary.opacity(0.10))
                .overlay(alignment: .leading) {
                    if let page { AddressProgress(progress: page.progress, loading: page.isLoading, tint: theme.accent).clipShape(.rect(cornerRadius: 10)) }
                }
        }
        .hoverEffect(.highlight)
        .accessibilityLabel("Address, \(host.isEmpty ? "empty" : host)")
        .accessibilityHint("Double-tap to search or enter an address")
    }
}
