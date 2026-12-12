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

/// The iPad's window, laid out like the Mac's: the Space's own background edge to edge, a floating Liquid Glass sidebar
/// (the Spaces drawer's content) on the left, and the page or tool as a rounded card beside it, under a glass toolbar.
/// The sidebar toggles from the toolbar, ⌃⌘S, or a swipe in from the left edge; its edge drags to resize it (and past
/// the narrowest width, away).
struct PadRootView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.colorScheme) private var systemScheme
    @Environment(\.accessibilityReduceTransparency) private var reduceTransparency
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var widthAtDragStart: CGFloat?

    private static let gap: CGFloat = 10
    private static let minWidth: CGFloat = 250
    private static let maxWidth: CGFloat = 460

    var body: some View {
        let theme = (model.isPrivateSelected ? SpaceTheme.privateBrowsing : model.theme(for: model.selectedSpaceId, system: systemScheme))
            .effective(reduceTransparency: reduceTransparency)
        ZStack(alignment: .leading) {
            SpaceBackgroundView(theme: theme, overGlass: true)
                .id(model.selectedSpaceId)
                .transition(.opacity)
                .ignoresSafeArea()
            HStack(spacing: 0) {
                if model.padSidebarVisible {
                    PadSidebar(theme: theme)
                        .frame(width: model.padSidebarWidth)
                        .padding(.leading, Self.gap)
                        .padding(.vertical, Self.gap)
                        .transition(reduceMotion ? .opacity : .move(edge: .leading).combined(with: .opacity))
                    resizeHandle
                }
                PadContent(theme: theme)
                    .padding(.trailing, Self.gap)
                    .padding(.vertical, Self.gap)
                    .padding(.leading, model.padSidebarVisible ? 0 : Self.gap)
            }
            if !model.padSidebarVisible { edgeSwipe }
        }
        .animation(reduceMotion ? .easeInOut(duration: 0.2) : .spring(response: 0.42, dampingFraction: 0.88), value: model.padSidebarVisible)
        .animation(reduceMotion ? nil : .easeInOut(duration: 0.3), value: model.selectedSpaceId)
    }

    /// The strip between sidebar and page: drag it to resize; it is the cursor's resize target too.
    private var resizeHandle: some View {
        Color.clear
            .frame(width: Self.gap + 4)
            .contentShape(.rect)
            .overlay {
                Capsule().fill(.secondary.opacity(0.35)).frame(width: 4, height: 36)
            }
            .hoverEffect(.highlight)
            .gesture(
                DragGesture(minimumDistance: 1, coordinateSpace: .global)
                    .onChanged { v in
                        let start = widthAtDragStart ?? model.padSidebarWidth
                        widthAtDragStart = start
                        model.padSidebarWidth = min(Self.maxWidth, max(Self.minWidth - 30, start + v.translation.width))
                    }
                    .onEnded { v in
                        defer { widthAtDragStart = nil }
                        if model.padSidebarWidth < Self.minWidth - 20 {
                            Haptics.tap()
                            model.padSidebarWidth = widthAtDragStart ?? 320
                            withAnimation { model.padSidebarVisible = false }
                        } else {
                            model.padSidebarWidth = max(Self.minWidth, model.padSidebarWidth)
                        }
                    }
            )
            .onTapGesture(count: 2) { model.padSidebarWidth = 320 }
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

/// The sidebar: an address field to search or open a tab, then the Space's tabs (the drawer's pages) with the Space
/// switcher along the bottom, all on one sheet of Liquid Glass tinted by the Space.
private struct PadSidebar: View {
    var theme: SpaceTheme
    @Environment(AppModel.self) private var model
    @Environment(\.accessibilityReduceTransparency) private var reduceTransparency

    private let shape = RoundedRectangle(cornerRadius: 30, style: .continuous)

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 8) {
                Button { model.showDrawer() } label: {
                    Image(systemName: "sidebar.left")
                        .font(.body.weight(.medium))
                        .frame(width: 40, height: 40)
                        .contentShape(.circle)
                }
                .buttonStyle(.plain)
                .glassEffect(.regular.interactive(), in: .circle)
                .hoverEffect(.lift)
                .accessibilityLabel("Hide sidebar")
                Button { model.newTabPanel(in: model.selectedSpaceId) } label: {
                    HStack(spacing: 8) {
                        Image(systemName: "magnifyingglass").font(.subheadline.weight(.medium))
                        Text("Search or enter address").lineLimit(1)
                        Spacer(minLength: 0)
                    }
                    .font(.callout)
                    .foregroundStyle(.secondary)
                    .padding(.horizontal, 14)
                    .frame(maxWidth: .infinity, minHeight: 40)
                    .contentShape(.capsule)
                }
                .buttonStyle(.plain)
                .glassEffect(.regular.interactive(), in: .capsule)
                .hoverEffect(.lift)
                .accessibilityLabel("New tab")
            }
            .padding(.horizontal, 12)
            .padding(.top, 12)
            DrawerView()
        }
        .background {
            if reduceTransparency {
                SpaceBackgroundView.surface(theme.effective(reduceTransparency: true))
            } else {
                Color.clear
                    .glassEffect(.regular.tint(SpaceBackgroundView.glassTint(theme)), in: shape)
                    .environment(\.colorScheme, theme.glassScheme)
            }
        }
        .clipShape(shape)
        .shadow(color: .black.opacity(0.16), radius: 20, y: 4)
        .environment(\.colorScheme, theme.colorScheme)
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Sidebar")
    }
}

// MARK: - Content

/// The page or tool as a rounded card, with the browser toolbar along its top.
private struct PadContent: View {
    var theme: SpaceTheme
    @Environment(AppModel.self) private var model
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    private let shape = RoundedRectangle(cornerRadius: 26, style: .continuous)

    var body: some View {
        ZStack {
            Color(uiColor: .systemBackground)
            VStack(spacing: 0) {
                if case .web(let ref) = model.route {
                    PadToolbar(page: model.page(for: ref))
                    BrowserScreen(ref: ref)
                        .transition(.opacity)
                } else if case .tool(let tabId) = model.route {
                    ToolScreen(tabId: tabId).id(tabId).transition(.opacity)
                } else if case .notes(let spaceId) = model.route {
                    NotesScreen(spaceId: spaceId).id(spaceId).transition(.opacity)
                }
            }
            if model.isAddressEntryActive || model.route == nil {
                AddressEntryView()
                    .transition(reduceMotion ? .opacity : .opacity.combined(with: .scale(scale: 0.98)))
                    .zIndex(1)
            }
        }
        .clipShape(shape)
        .overlay { shape.strokeBorder(.white.opacity(0.10), lineWidth: 0.5) }
        .shadow(color: .black.opacity(0.18), radius: 18, y: 6)
        .animation(.easeInOut(duration: 0.2), value: model.route)
        .animation(reduceMotion ? .easeInOut(duration: 0.15) : .spring(response: 0.36, dampingFraction: 0.86), value: model.isAddressEntryActive)
    }
}

/// The toolbar over a page: sidebar, back, forward, reload, the address (tap to search; the page's load fills it), share,
/// page options and a new tab, as Liquid Glass that merges as the buttons draw together.
private struct PadToolbar: View {
    var page: WebPage
    @Environment(AppModel.self) private var model
    @Namespace private var glass

    var body: some View {
        GlassEffectContainer(spacing: 10) {
            HStack(spacing: 10) {
                if !model.padSidebarVisible {
                    barButton("sidebar.left", "Show sidebar", id: "side") { model.showDrawer() }
                }
                HStack(spacing: 2) {
                    barButton("chevron.backward", "Back", id: "back", enabled: page.canGoBack, bare: true) { page.goBack() }
                    barButton("chevron.forward", "Forward", id: "fwd", enabled: page.canGoForward, bare: true) { page.goForward() }
                }
                .glassEffect(.regular.interactive(), in: .capsule)
                .glassEffectID("nav", in: glass)
                barButton(page.isLoading ? "xmark" : "arrow.clockwise", page.isLoading ? "Stop" : "Reload", id: "reload") {
                    page.isLoading ? page.stop() : page.reload()
                }
                addressPill
                if let url = page.url { ShareLink(item: url) { icon("square.and.arrow.up") }.buttonStyle(.plain).padCircle(glass, "share").accessibilityLabel("Share") }
                barButton("ellipsis", "Page options", id: "menu") { model.sheet = .pageOptions }
                barButton("plus", "New tab", id: "new") { model.newTabPanel(in: model.selectedSpaceId) }
            }
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 10)
        .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
    }

    private func icon(_ name: String) -> some View {
        Image(systemName: name)
            .font(.body.weight(.medium))
            .frame(width: 44, height: 44)
            .contentShape(.circle)
    }

    private func barButton(_ symbol: String, _ label: String, id: String, enabled: Bool = true, bare: Bool = false,
                           action: @escaping () -> Void) -> some View {
        Button(action: action) { icon(symbol).opacity(enabled ? 1 : 0.35) }
            .buttonStyle(.plain)
            .disabled(!enabled)
            .padCircle(bare ? nil : glass, id)
            .accessibilityLabel(label)
    }

    private var addressPill: some View {
        Button { model.showSearch(newTab: false) } label: {
            HStack(spacing: 6) {
                if page.ref.isPrivate {
                    Image(systemName: "eye.slash").font(.caption.weight(.semibold))
                } else if page.url?.scheme == "https" {
                    Image(systemName: "lock.fill").font(.caption2).foregroundStyle(.secondary)
                }
                Text(page.blockedHostLocalURL != nil ? URLInput.display(page.url) : (page.displayHost.isEmpty ? "Search or enter address" : page.displayHost))
                    .font(.callout.weight(.medium))
                    .lineLimit(1)
                    .foregroundStyle(page.displayHost.isEmpty ? .secondary : .primary)
            }
            .padding(.horizontal, 16)
            .frame(maxWidth: .infinity, minHeight: 44)
            .contentShape(.capsule)
        }
        .buttonStyle(.plain)
        .background(AddressProgress(progress: page.progress, loading: page.isLoading, tint: model.activeTheme.accent))
        .glassEffect(.regular.interactive(), in: .capsule)
        .glassEffectID("address", in: glass)
        .hoverEffect(.highlight)
        .accessibilityLabel("Address, \(page.displayHost.isEmpty ? "empty" : page.displayHost)")
        .accessibilityHint("Double-tap to search or enter an address")
    }
}

private extension View {
    /// A circle of interactive glass that joins its neighbours in the toolbar's glass container.
    @ViewBuilder func padCircle(_ ns: Namespace.ID?, _ id: String) -> some View {
        if let ns {
            self.glassEffect(.regular.interactive(), in: .circle).glassEffectID(id, in: ns).hoverEffect(.lift)
        } else {
            self.hoverEffect(.highlight)
        }
    }
}
