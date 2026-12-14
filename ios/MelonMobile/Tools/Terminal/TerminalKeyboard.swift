import UIKit

/// A modifier of the terminal keyboard. Ctrl and Alt are applied by the terminal surface (so they also work for the system
/// keyboard and hardware keys); the others live in the keyboard.
enum ModKind: Hashable { case shift, ctrl, alt, cmd, fn }

/// Off; on for the next key; on until switched off.
enum ModState { case off, once, locked }

/// The look of the terminal keyboard: flat graphite keys, one green accent for what is active.
private enum KB {
    static func hex(_ v: UInt32, _ a: CGFloat = 1) -> UIColor {
        UIColor(red: CGFloat((v >> 16) & 0xFF) / 255, green: CGFloat((v >> 8) & 0xFF) / 255, blue: CGFloat(v & 0xFF) / 255, alpha: a)
    }
    static let background = hex(0x101214)
    static let key = hex(0x292C30)
    static let keyDown = hex(0x3A3F45)
    static let modifier = hex(0x202327)
    static let modifierDown = hex(0x30353A)
    static let text = hex(0xF3F4F5)
    static let muted = hex(0x858B91)
    static let accent = hex(0x51FFA1)
    static let activeFill = hex(0x163126)
}

// MARK: Key definitions

struct KeyDef {
    enum Action {
        case char                    // types `label` (shifted: `shifted`, or the capital)
        case send(TerminalKey)
        case mod(ModKind)
        case caps                    // Caps Lock, or Ctrl / Esc when remapped
        case page(Int)               // iPhone: 0 letters, 1 symbols, 2 more symbols
        case shortcut(Int)           // a customizable key of the Fn layer
        case space
        case spacer
    }
    var id: String
    var label = ""
    /// Shown small above the label.
    var top: String?
    /// Typed on a flick down.
    var flick: String?
    var shifted: String?
    var symbol: String?
    var action: Action = .char
    var weight: CGFloat = 1
    var isModifier = false
    var repeats = false
    var longPress: TerminalKey?
    /// Two half-height keys, one above the other (the arrow cluster's up and down).
    var stack: [KeyDef] = []
    /// The top text is big and the label small (⌃ over "control").
    var bigTop = false
    var a11y: String?
}

private struct Row {
    var keys: [KeyDef]
    var height: CGFloat = 1
    /// The row scrolls sideways when its keys do not fit (iPhone function keys).
    var scrolls = false
}

// MARK: Key cap

private final class KeyCap: UIView {
    enum Event { case down, tap, flick, long, repeatTick, drag(dx: Int, dy: Int), up(held: TimeInterval) }

    var def: KeyDef { didSet { apply() } }
    var handler: ((KeyCap, Event) -> Void)?
    var modState: ModState = .off { didSet { if oldValue != modState { restyle(animated: true) } } }
    var uppercase = false { didSet { if oldValue != uppercase { apply() } } }
    var symbolOverride: String? { didSet { if oldValue != symbolOverride { apply() } } }
    private(set) var isDown = false

    private let topLabel = UILabel()
    private let mainLabel = UILabel()
    private let icon = UIImageView()
    private var start = CGPoint.zero
    private var began = Date()
    private var longTimer: Timer?
    private var repeatTimer: Timer?
    private var consumed = false
    private var dragged = false
    private var dragOrigin = CGPoint.zero
    private var lastStep = (x: 0, y: 0)

    init(def: KeyDef) {
        self.def = def
        super.init(frame: .zero)
        layer.cornerRadius = 7
        layer.cornerCurve = .continuous
        layer.shadowOffset = .zero
        isMultipleTouchEnabled = false
        for l in [topLabel, mainLabel] {
            l.textAlignment = .center
            l.adjustsFontSizeToFitWidth = true
            l.minimumScaleFactor = 0.6
            l.isUserInteractionEnabled = false
            addSubview(l)
        }
        icon.contentMode = .center
        icon.isUserInteractionEnabled = false
        addSubview(icon)
        isAccessibilityElement = true
        accessibilityTraits = .keyboardKey
        apply()
    }

    required init?(coder: NSCoder) { fatalError() }

    private var isPad: Bool { UIDevice.current.userInterfaceIdiom == .pad }

    private func apply() {
        let big: CGFloat = isPad ? 19 : 20
        let text = uppercase && def.label.count == 1 ? def.label.uppercased() : def.label
        mainLabel.text = text
        topLabel.text = def.top
        mainLabel.isHidden = text.isEmpty
        topLabel.isHidden = def.top == nil
        if def.bigTop {
            topLabel.font = .systemFont(ofSize: isPad ? 15 : 14, weight: .regular)
            mainLabel.font = .systemFont(ofSize: isPad ? 10 : 9, weight: .regular)
        } else {
            topLabel.font = .systemFont(ofSize: isPad ? 11 : 9, weight: .regular)
            let small = text.count > 1
            mainLabel.font = .systemFont(ofSize: small ? (isPad ? 13 : 12) : big, weight: .regular)
        }
        if let name = symbolOverride ?? def.symbol {
            icon.image = UIImage(systemName: name, withConfiguration: UIImage.SymbolConfiguration(pointSize: isPad ? 16 : 15, weight: .regular))
            icon.isHidden = false
        } else {
            icon.image = nil
            icon.isHidden = true
        }
        accessibilityLabel = def.a11y ?? (def.label.isEmpty ? def.symbol : def.label)
        restyle(animated: false)
        setNeedsLayout()
    }

    private func restyle(animated: Bool) {
        let active = modState != .off
        let locked = modState == .locked
        let fill: UIColor = locked ? KB.accent : active ? KB.activeFill : (def.isModifier ? KB.modifier : KB.key)
        let shown = isDown && !active ? (def.isModifier ? KB.modifierDown : KB.keyDown) : fill
        let fg = locked ? KB.background : active ? KB.accent : KB.text
        let sub = locked ? KB.background : active ? KB.accent : KB.muted
        let changes = {
            self.backgroundColor = shown
            self.mainLabel.textColor = self.def.bigTop && !active ? KB.muted : fg
            self.topLabel.textColor = self.def.bigTop ? fg : sub
            self.icon.tintColor = fg
            self.layer.shadowOpacity = active ? (locked ? 0.7 : 0.55) : 0
            self.layer.shadowRadius = 7
            self.layer.shadowColor = KB.accent.cgColor
            self.transform = self.isDown ? CGAffineTransform(scaleX: 0.955, y: 0.955) : .identity
        }
        if animated {
            UIView.animate(withDuration: 0.09, delay: 0, options: [.allowUserInteraction, .beginFromCurrentState, .curveEaseOut], animations: changes)
        } else {
            changes()
        }
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        layer.shadowPath = UIBezierPath(roundedRect: bounds, cornerRadius: layer.cornerRadius).cgPath
        icon.frame = bounds
        let w = bounds.width, h = bounds.height
        if topLabel.isHidden {
            mainLabel.frame = CGRect(x: 2, y: 0, width: w - 4, height: h)
        } else if def.bigTop {
            topLabel.frame = CGRect(x: 2, y: h * 0.12, width: w - 4, height: h * 0.42)
            mainLabel.frame = CGRect(x: 2, y: h * 0.52, width: w - 4, height: h * 0.34)
        } else {
            topLabel.frame = CGRect(x: 2, y: h * 0.08, width: w - 4, height: h * 0.3)
            mainLabel.frame = CGRect(x: 2, y: h * 0.36, width: w - 4, height: h * 0.54)
        }
        if !icon.isHidden && !mainLabel.isHidden {
            icon.frame = CGRect(x: 0, y: 0, width: w, height: h * 0.6)
            mainLabel.frame = CGRect(x: 2, y: h * 0.58, width: w - 4, height: h * 0.34)
        }
    }

    // MARK: Touches

    override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent?) {
        guard let t = touches.first else { return }
        if case .spacer = def.action { return }
        start = t.location(in: self)
        dragOrigin = t.location(in: superview)
        lastStep = (0, 0)
        began = Date()
        consumed = false
        dragged = false
        isDown = true
        restyle(animated: true)
        handler?(self, .down)
        if def.repeats {
            consumed = true
            handler?(self, .repeatTick)
            repeatTimer = Timer.scheduledTimer(withTimeInterval: 0.4, repeats: false) { [weak self] _ in
                MainActor.assumeIsolated {
                    guard let self, self.isDown else { return }
                    self.handler?(self, .repeatTick)
                    self.repeatTimer = Timer.scheduledTimer(withTimeInterval: 0.06, repeats: true) { [weak self] _ in
                        MainActor.assumeIsolated { if let self { self.handler?(self, .repeatTick) } }
                    }
                }
            }
        } else if def.longPress != nil {
            longTimer = Timer.scheduledTimer(withTimeInterval: 0.45, repeats: false) { [weak self] _ in
                MainActor.assumeIsolated {
                    guard let self, self.isDown, !self.consumed else { return }
                    self.consumed = true
                    self.handler?(self, .long)
                }
            }
        }
    }

    override func touchesMoved(_ touches: Set<UITouch>, with event: UIEvent?) {
        guard let t = touches.first, isDown else { return }
        if case .space = def.action {
            // Dragging along the space bar steers the cursor: a step every 14 pt across, 26 pt up or down.
            let p = t.location(in: superview)
            let sx = Int(((p.x - dragOrigin.x) / 14).rounded(.towardZero))
            let sy = Int(((p.y - dragOrigin.y) / 26).rounded(.towardZero))
            if sx != lastStep.x || sy != lastStep.y {
                dragged = true
                consumed = true
                handler?(self, .drag(dx: sx - lastStep.x, dy: sy - lastStep.y))
                lastStep = (sx, sy)
            }
        }
    }

    override func touchesEnded(_ touches: Set<UITouch>, with event: UIEvent?) {
        guard isDown else { return }
        let t = touches.first
        finish()
        let held = Date().timeIntervalSince(began)
        handler?(self, .up(held: held))
        guard !consumed, let t else { return }
        let p = t.location(in: self)
        guard p.x > -20, p.x < bounds.width + 20, p.y > -20 else { return }
        if def.flick != nil, p.y - start.y > 14, abs(p.x - start.x) < (p.y - start.y) {
            handler?(self, .flick)
        } else {
            handler?(self, .tap)
        }
    }

    override func touchesCancelled(_ touches: Set<UITouch>, with event: UIEvent?) {
        guard isDown else { return }
        finish()
        handler?(self, .up(held: 0))
    }

    private func finish() {
        isDown = false
        longTimer?.invalidate(); longTimer = nil
        repeatTimer?.invalidate(); repeatTimer = nil
        restyle(animated: true)
    }
}

// MARK: The keyboard

/// The terminal keyboard. iPad: a MacBook-style ANSI keyboard (function row, number row, modifiers both sides, an
/// inverted-T of arrows) scaled to the width. iPhone: QWERTY with the terminal keys above and navigation below. Fn swaps
/// the function row (iPad) or the top and bottom rows (iPhone). Shift, Ctrl, Alt, Cmd and Fn each tap for the next key,
/// double-tap to lock, or hold to use while held.
final class TerminalKeyboardView: UIInputView, UIInputViewAudioFeedback, UIContextMenuInteractionDelegate {
    var enableInputClicksWhenVisible: Bool { true }

    static let capsActionKey = "terminal.capsAction"
    static let shortcutsKey = "terminal.fnShortcuts"
    static let defaultShortcuts = ["^C", "^D", "^Z", "^L", "^R", "copy", "paste", "home", "end", "pgup", "pgdn", "del"]

    private let onKey: (TerminalKey) -> Void
    private let isPad = UIDevice.current.userInterfaceIdiom == .pad
    private var states: [ModKind: ModState] = [:]
    private var lastTap: [ModKind: Date] = [:]
    private var pressActivated: Set<ModKind> = []
    private var page = 0
    private var pool: [String: KeyCap] = [:]
    private var rows: [Row] = []
    private let content = UIView()
    private let topScroll = UIScrollView()
    private let haptic = UIImpactFeedbackGenerator(style: .light)
    private var lastHeight: CGFloat = 0
    private lazy var heightConstraint = heightAnchor.constraint(equalToConstant: 300)

    init(onKey: @escaping (TerminalKey) -> Void) {
        self.onKey = onKey
        super.init(frame: CGRect(x: 0, y: 0, width: 320, height: 300), inputViewStyle: .default)
        allowsSelfSizing = true
        translatesAutoresizingMaskIntoConstraints = false
        heightConstraint.priority = .init(999)
        heightConstraint.isActive = true
        backgroundColor = KB.background
        overrideUserInterfaceStyle = .dark
        addSubview(content)
        topScroll.showsHorizontalScrollIndicator = false
        topScroll.delaysContentTouches = false
        topScroll.canCancelContentTouches = true
        topScroll.clipsToBounds = false
        addSubview(topScroll)
        rebuild()
    }

    required init?(coder: NSCoder) { fatalError() }

    override func didMoveToWindow() {
        super.didMoveToWindow()
        if window != nil { rebuild() }   // picks up a changed caps-lock setting or shortcut list
    }

    // MARK: State

    private func state(_ k: ModKind) -> ModState { states[k] ?? .off }

    /// Ctrl and Alt are owned by the terminal; it tells the keyboard when they change or are used up.
    func setMod(_ kind: ModKind, _ s: ModState) {
        guard state(kind) != s else { return }
        states[kind] = s
        refresh()
    }

    private func change(_ kind: ModKind, to s: ModState) {
        guard state(kind) != s else { return }
        states[kind] = s
        if kind == .ctrl || kind == .alt { onKey(.setMod(kind, s)) }
        if kind == .fn { rebuild() }
        refresh()
    }

    private func modDown(_ k: ModKind) {
        let now = Date()
        switch state(k) {
        case .off:
            pressActivated.insert(k)
            change(k, to: .once)
        case .once:
            if let t = lastTap[k], now.timeIntervalSince(t) < 0.4 { change(k, to: .locked) } else { change(k, to: .off) }
        case .locked:
            change(k, to: .off)
        }
        lastTap[k] = now
    }

    private func modUp(_ k: ModKind, held: TimeInterval) {
        defer { pressActivated.remove(k) }
        // Held: the modifier was only for as long as the finger stayed.
        if held > 0.4, pressActivated.contains(k), state(k) == .once { change(k, to: .off) }
    }

    /// A key was typed: what was on for one key goes off.
    private func used() {
        for k in [ModKind.shift, .cmd, .fn] where state(k) == .once { change(k, to: .off) }
    }

    private func refresh() {
        let shiftOn = state(.shift) != .off
        for cap in pool.values {
            cap.symbolOverride = nil
            switch cap.def.action {
            case .mod(let k):
                cap.modState = state(k)
                if k == .shift { cap.symbolOverride = state(.shift) == .locked ? "capslock.fill" : state(.shift) == .once ? "shift.fill" : "shift" }
            case .caps:
                cap.modState = capsAction == "ctrl" ? state(.ctrl) : (state(.shift) == .locked ? .locked : .off)
            case .char:
                cap.modState = .off
                cap.uppercase = shiftOn
            default:
                cap.modState = .off
            }
        }
    }

    private var capsAction: String { UserDefaults.standard.string(forKey: Self.capsActionKey) ?? "caps" }

    // MARK: Layouts

    private static func key(_ c: String, flick: String? = nil, weight: CGFloat = 1) -> KeyDef {
        var k = KeyDef(id: "k." + c, label: c, top: flick, flick: flick, shifted: flick, weight: weight)
        k.a11y = c
        return k
    }

    private static func letters(_ s: String, digits: Bool = false) -> [KeyDef] {
        let nums = Array("1234567890")
        return s.enumerated().map { i, ch in
            var k = KeyDef(id: "k." + String(ch), label: String(ch))
            if digits, i < nums.count { k.top = String(nums[i]); k.flick = String(nums[i]) }
            return k
        }
    }

    private static func send(_ id: String, _ label: String, _ key: TerminalKey, weight: CGFloat = 1, symbol: String? = nil,
                             a11y: String? = nil, repeats: Bool = false, modifier: Bool = true) -> KeyDef {
        var k = KeyDef(id: id, label: symbol == nil ? label : "", symbol: symbol, action: .send(key), weight: weight)
        k.isModifier = modifier
        k.repeats = repeats
        k.a11y = a11y ?? label
        return k
    }

    private static func mod(_ id: String, _ kind: ModKind, label: String, top: String? = nil, symbol: String? = nil,
                            weight: CGFloat, a11y: String) -> KeyDef {
        var k = KeyDef(id: id, label: label, top: top, symbol: symbol, action: .mod(kind), weight: weight)
        k.isModifier = true
        k.bigTop = top != nil
        k.a11y = a11y
        return k
    }

    static func shortcut(_ id: String) -> (label: String, key: TerminalKey) {
        if id.hasPrefix("^"), let c = id.dropFirst().first { return (id, .control(Character(c.lowercased()))) }
        switch id {
        case "copy": return ("Copy", .copy)
        case "paste": return ("Paste", .paste)
        case "selectall": return ("Select", .selectAll)
        case "home": return ("Home", .home)
        case "end": return ("End", .end)
        case "pgup": return ("PgUp", .pageUp)
        case "pgdn": return ("PgDn", .pageDown)
        case "del": return ("Del", .delete)
        case "tab": return ("Tab", .tab)
        case "esc": return ("Esc", .esc)
        default: return (id, .text(id))
        }
    }

    private var shortcuts: [String] {
        let s = UserDefaults.standard.stringArray(forKey: Self.shortcutsKey) ?? []
        return s.count == 12 ? s : Self.defaultShortcuts
    }

    private func makeRows() -> [Row] {
        isPad ? padRows() : phoneRows()
    }

    private func shortcutKeys() -> [KeyDef] {
        shortcuts.enumerated().map { i, id in
            let s = Self.shortcut(id)
            var k = KeyDef(id: "sc\(i)", label: s.label, action: .shortcut(i))
            k.isModifier = true
            k.a11y = s.label + " shortcut"
            return k
        }
    }

    private func padRows() -> [Row] {
        let fnOn = state(.fn) != .off
        var fRow: [KeyDef] = [Self.send("esc", "esc", .esc, weight: 1.5, a11y: "Escape")]
        if fnOn {
            fRow += shortcutKeys()
        } else {
            for n in 1...12 {
                var k = Self.send("F\(n)", "F\(n)", .fn(n), a11y: "F\(n)")
                k.isModifier = true
                fRow.append(k)
            }
        }
        var board = Self.send("board", "", .systemKeyboard, weight: 1.5, symbol: "keyboard", a11y: "Letters keyboard, hold to hide")
        board.longPress = .hide
        fRow.append(board)

        let numbers: [(String, String)] = [("`", "~"), ("1", "!"), ("2", "@"), ("3", "#"), ("4", "$"), ("5", "%"), ("6", "^"), ("7", "&"),
                                           ("8", "*"), ("9", "("), ("0", ")"), ("-", "_"), ("=", "+")]
        var r1 = numbers.map { Self.key($0.0, flick: $0.1) }
        r1.append(Self.send("delete", "", .backspace, weight: 2, symbol: "delete.left", a11y: "Delete", repeats: true))

        var r2: [KeyDef] = [Self.send("tab", "tab", .tab, weight: 1.5, a11y: "Tab")]
        r2 += Self.letters("qwertyuiop")
        r2 += [Self.key("[", flick: "{"), Self.key("]", flick: "}"), Self.key("\\", flick: "|", weight: 1.5)]

        var caps = KeyDef(id: "caps", label: capsLabel, action: .caps, weight: 1.75)
        caps.isModifier = true
        caps.a11y = "Caps lock"
        var r3: [KeyDef] = [caps]
        r3 += Self.letters("asdfghjkl")
        r3 += [Self.key(";", flick: ":"), Self.key("'", flick: "\"")]
        r3.append(Self.send("return", "return", .enter, weight: 2.25, a11y: "Return"))

        var r4: [KeyDef] = [Self.mod("shift.l", .shift, label: "", symbol: "shift", weight: 2.25, a11y: "Shift")]
        r4 += Self.letters("zxcvbnm")
        r4 += [Self.key(",", flick: "<"), Self.key(".", flick: ">"), Self.key("/", flick: "?")]
        r4.append(Self.mod("shift.r", .shift, label: "", symbol: "shift", weight: 2.75, a11y: "Shift"))

        var space = KeyDef(id: "space", label: "", action: .space, weight: 5.5)
        space.a11y = "Space"
        var up = Self.send("up", "", .up, symbol: "chevron.up", a11y: "Up arrow", repeats: true)
        var down = Self.send("down", "", .down, symbol: "chevron.down", a11y: "Down arrow", repeats: true)
        up.isModifier = false; down.isModifier = false
        var cluster = KeyDef(id: "ud", label: "", action: .spacer, weight: 1)
        cluster.stack = [up, down]
        var left = Self.send("left", "", .left, symbol: "chevron.left", a11y: "Left arrow", repeats: true)
        var right = Self.send("right", "", .right, symbol: "chevron.right", a11y: "Right arrow", repeats: true)
        left.isModifier = false; right.isModifier = false
        let r5: [KeyDef] = [
            Self.mod("fn", .fn, label: "fn", weight: 1, a11y: "Function layer"),
            Self.mod("ctrl", .ctrl, label: "control", top: "⌃", weight: 1, a11y: "Control"),
            Self.mod("alt.l", .alt, label: "option", top: "⌥", weight: 1, a11y: "Option"),
            Self.mod("cmd.l", .cmd, label: "command", top: "⌘", weight: 1.25, a11y: "Command"),
            space,
            Self.mod("cmd.r", .cmd, label: "command", top: "⌘", weight: 1.25, a11y: "Command"),
            Self.mod("alt.r", .alt, label: "option", top: "⌥", weight: 1, a11y: "Option"),
            left, cluster, right,
        ]
        return [Row(keys: fRow, height: 0.62), Row(keys: r1), Row(keys: r2), Row(keys: r3), Row(keys: r4), Row(keys: r5)]
    }

    private var capsLabel: String {
        switch capsAction { case "ctrl": return "control"; case "esc": return "esc"; default: return "caps lock" }
    }

    private func phoneRows() -> [Row] {
        let fnOn = state(.fn) != .off
        func spacer(_ w: CGFloat, _ id: String) -> KeyDef { KeyDef(id: id, action: .spacer, weight: w) }
        var top: [KeyDef]
        if fnOn {
            top = (1...12).map { n in
                var k = Self.send("F\(n)", "F\(n)", .fn(n), a11y: "F\(n)")
                k.isModifier = true
                return k
            }
        } else {
            top = [Self.send("esc", "esc", .esc, a11y: "Escape"), Self.send("tab", "tab", .tab, a11y: "Tab"),
                   Self.mod("ctrl", .ctrl, label: "ctrl", weight: 1, a11y: "Control"),
                   Self.mod("alt", .alt, label: "alt", weight: 1, a11y: "Alt"),
                   Self.key("/"), Self.key("|"), Self.key("~")]
            for i in top.indices where i >= 4 { top[i].isModifier = true }
        }
        var rowsOut: [Row] = [Row(keys: top, scrolls: true)]
        let del = Self.send("delete", "", .backspace, weight: 1.5, symbol: "delete.left", a11y: "Delete", repeats: true)
        switch page {
        case 1:
            rowsOut.append(Row(keys: "1234567890".map { Self.key(String($0)) }))
            rowsOut.append(Row(keys: ["-", "/", ":", ";", "(", ")", "$", "&", "@", "\""].map { Self.key($0) }))
            var more = KeyDef(id: "shift", label: "#+=", action: .page(2), weight: 1.5)
            more.isModifier = true
            rowsOut.append(Row(keys: [more] + [".", ",", "?", "!", "'"].map { Self.key($0, weight: 1.4) } + [del]))
        case 2:
            rowsOut.append(Row(keys: ["[", "]", "{", "}", "#", "%", "^", "*", "+", "="].map { Self.key($0) }))
            rowsOut.append(Row(keys: [spacer(1.5, "sp1")] + ["_", "\\", "|", "~", "<", ">", "`"].map { Self.key($0) } + [spacer(1.5, "sp2")]))
            var back = KeyDef(id: "shift", label: "123", action: .page(1), weight: 1.5)
            back.isModifier = true
            rowsOut.append(Row(keys: [back] + [".", ",", "?", "!", "'"].map { Self.key($0, weight: 1.4) } + [del]))
        default:
            rowsOut.append(Row(keys: Self.letters("qwertyuiop", digits: true)))
            rowsOut.append(Row(keys: [spacer(0.5, "sp1")] + Self.letters("asdfghjkl") + [spacer(0.5, "sp2")]))
            let shift = Self.mod("shift", .shift, label: "", symbol: "shift", weight: 1.5, a11y: "Shift")
            rowsOut.append(Row(keys: [shift] + Self.letters("zxcvbnm") + [del]))
        }
        var layer = KeyDef(id: "page", label: page == 0 ? "123" : "ABC", action: .page(page == 0 ? 1 : 0), weight: 1.4)
        layer.isModifier = true
        var space = KeyDef(id: "space", label: "space", action: .space, weight: 4.4)
        space.a11y = "Space"
        let ret = Self.send("return", "return", .enter, weight: 2.2, a11y: "Return")
        var comma = Self.key(","); comma.isModifier = true
        var dot = Self.key("."); dot.isModifier = true
        rowsOut.append(Row(keys: [layer, comma, space, dot, ret]))

        var nav: [KeyDef] = [Self.mod("fn", .fn, label: "fn", weight: fnOn ? 1 : 1.6, a11y: "Function layer")]
        if fnOn {
            nav += [Self.send("home", "Home", .home), Self.send("end", "End", .end), Self.send("pgup", "PgUp", .pageUp, a11y: "Page up"),
                    Self.send("pgdn", "PgDn", .pageDown, a11y: "Page down"), Self.send("del", "Del", .delete, a11y: "Forward delete")]
        } else {
            var board = Self.send("board", "", .systemKeyboard, weight: 2, symbol: "keyboard", a11y: "Letters keyboard, hold to hide")
            board.longPress = .hide
            let arrows: [KeyDef] = [Self.send("left", "", .left, weight: 1.6, symbol: "chevron.left", a11y: "Left arrow", repeats: true),
                                    Self.send("down", "", .down, weight: 1.6, symbol: "chevron.down", a11y: "Down arrow", repeats: true),
                                    Self.send("up", "", .up, weight: 1.6, symbol: "chevron.up", a11y: "Up arrow", repeats: true),
                                    Self.send("right", "", .right, weight: 1.6, symbol: "chevron.right", a11y: "Right arrow", repeats: true)]
            nav += arrows + [board]
        }
        rowsOut.append(Row(keys: nav))
        return rowsOut
    }

    // MARK: Building

    private func rebuild() {
        rows = makeRows()
        // The same character can be on two rows (the "/" above and in the symbols): every key needs its own id.
        var seen: [String: Int] = [:]
        func unique(_ d: inout KeyDef) {
            let n = seen[d.id, default: 0]
            seen[d.id] = n + 1
            if n > 0 { d.id += "#\(n)" }
        }
        for r in rows.indices {
            for k in rows[r].keys.indices {
                unique(&rows[r].keys[k])
                for s in rows[r].keys[k].stack.indices { unique(&rows[r].keys[k].stack[s]) }
            }
        }
        var used = Set<String>()
        func place(_ d: KeyDef, in parent: UIView) {
            used.insert(d.id)
            if let cap = pool[d.id] {
                cap.def = d
                if cap.superview !== parent { parent.addSubview(cap) }
            } else {
                let cap = KeyCap(def: d)
                cap.handler = { [weak self] c, e in self?.handle(c, e) }
                pool[d.id] = cap
                parent.addSubview(cap)
            }
            if case .shortcut = d.action, let cap = pool[d.id], cap.interactions.isEmpty {
                cap.addInteraction(UIContextMenuInteraction(delegate: self))
            }
        }
        for row in rows {
            for d in row.keys {
                if case .spacer = d.action, d.stack.isEmpty { continue }
                if d.stack.isEmpty { place(d, in: row.scrolls ? topScroll : content) } else { for s in d.stack { place(s, in: content) } }
            }
        }
        for (id, cap) in pool where !used.contains(id) {
            cap.removeFromSuperview()
            pool[id] = nil
        }
        refresh()
        setNeedsLayout()
    }

    // MARK: Layout

    private struct Metrics { var keyH: CGFloat; var gap: CGFloat; var margin: CGFloat; var top: CGFloat; var bottom: CGFloat; var total: CGFloat }

    private func metrics(width w: CGFloat) -> Metrics {
        let bottom = max(safeAreaInsets.bottom, isPad ? 10 : 6)
        let weights = rows.reduce(0) { $0 + $1.height }
        if isPad {
            let gap: CGFloat = w > 1000 ? 7 : 6
            let margin: CGFloat = 8
            let u = (w - 2 * margin - 14 * gap) / 15
            let keyH = min(max(u * 0.92, 42), 62)
            return Metrics(keyH: keyH, gap: gap, margin: margin, top: 8, bottom: bottom,
                           total: 8 + weights * keyH + CGFloat(rows.count - 1) * gap + bottom)
        }
        let compact = traitCollection.verticalSizeClass == .compact
        let keyH: CGFloat = compact ? 28 : 38
        let gap: CGFloat = compact ? 4 : 6
        return Metrics(keyH: keyH, gap: gap, margin: 3, top: compact ? 4 : 8, bottom: compact ? 4 : bottom,
                       total: (compact ? 4 : 8) + weights * keyH + CGFloat(rows.count - 1) * gap + (compact ? 4 : bottom))
    }

    override var intrinsicContentSize: CGSize {
        let w = bounds.width > 0 ? bounds.width : (window?.bounds.width ?? UIScreen.main.bounds.width)
        return CGSize(width: UIView.noIntrinsicMetric, height: metrics(width: w).total)
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        let m = metrics(width: bounds.width)
        if abs(m.total - lastHeight) > 0.5 { lastHeight = m.total; heightConstraint.constant = m.total; invalidateIntrinsicContentSize() }
        let leftInset = max(safeAreaInsets.left, 0), rightInset = max(safeAreaInsets.right, 0)
        let x0 = m.margin + leftInset
        let availW = bounds.width - 2 * m.margin - leftInset - rightInset
        content.frame = bounds
        var y = m.top
        for row in rows {
            let h = m.keyH * row.height
            if row.scrolls {
                topScroll.frame = CGRect(x: 0, y: y, width: bounds.width, height: h)
                let kw = (availW - 6 * m.gap) / 7
                var x = x0
                for d in row.keys {
                    pool[d.id]?.frame = CGRect(x: x, y: 0, width: kw, height: h)
                    x += kw + m.gap
                }
                topScroll.contentSize = CGSize(width: max(bounds.width, x - m.gap + m.margin + rightInset), height: h)
                if topScroll.contentOffset.x > topScroll.contentSize.width - bounds.width { topScroll.contentOffset.x = 0 }
            } else {
                let total = row.keys.reduce(0) { $0 + $1.weight }
                let unit = (availW - CGFloat(row.keys.count - 1) * m.gap) / total
                var x = x0
                for d in row.keys {
                    let w = unit * d.weight
                    if !d.stack.isEmpty {
                        let half = (h - m.gap) / 2
                        for (i, s) in d.stack.enumerated() {
                            pool[s.id]?.frame = CGRect(x: x, y: y + CGFloat(i) * (half + m.gap), width: w, height: half)
                        }
                    } else {
                        pool[d.id]?.frame = CGRect(x: x, y: y, width: w, height: h)
                    }
                    x += w + m.gap
                }
            }
            y += h + m.gap
        }
    }

    // MARK: Keys

    private func handle(_ cap: KeyCap, _ event: KeyCap.Event) {
        let action: KeyDef.Action = {
            if case .caps = cap.def.action {
                switch capsAction {
                case "ctrl": return .mod(.ctrl)
                case "esc": return .send(.esc)
                default: return cap.def.action
                }
            }
            return cap.def.action
        }()
        switch event {
        case .down:
            haptic.impactOccurred(intensity: 0.5)
            if case .mod(let k) = action { modDown(k) }
            if case .caps = action { change(.shift, to: state(.shift) == .locked ? .off : .locked) }
        case .up(let held):
            if case .mod(let k) = action { modUp(k, held: held) }
        case .repeatTick:
            if case .send(let k) = action { fire(k) }
        case .drag(let dx, let dy):
            for _ in 0..<abs(dx) { fire(dx > 0 ? .right : .left, consume: false) }
            for _ in 0..<abs(dy) { fire(dy > 0 ? .down : .up, consume: false) }
            haptic.impactOccurred(intensity: 0.25)
        case .long:
            if let k = cap.def.longPress { onKey(k) }
        case .flick:
            if case .char = action, let f = cap.def.flick { type(f) }
        case .tap:
            switch action {
            case .char: type(shifted: cap.def)
            case .space: type(" ")
            case .send(let k):
                if cap.def.repeats { break }   // sent on touch down
                fire(k)
            case .shortcut(let i):
                let s = Self.shortcut(shortcuts[i])
                fire(s.key)
            case .page(let n):
                page = n
                rebuild()
            default: break
            }
        }
    }

    private func fire(_ key: TerminalKey, consume: Bool = true) {
        onKey(key)
        if consume { used() }
    }

    private func type(shifted d: KeyDef) {
        let on = state(.shift) != .off
        type(on ? (d.shifted ?? d.label.uppercased()) : d.label)
    }

    private func type(_ text: String) {
        if state(.cmd) != .off {
            // Command is for the app, not the shell: copy, paste and select all.
            switch text.lowercased() {
            case "c": onKey(.copy)
            case "v": onKey(.paste)
            case "a": onKey(.selectAll)
            default: break
            }
            used()
            return
        }
        onKey(.text(text))
        used()
    }

    // MARK: Fn shortcut menu

    func contextMenuInteraction(_ interaction: UIContextMenuInteraction, configurationForMenuAtLocation location: CGPoint) -> UIContextMenuConfiguration? {
        guard let cap = interaction.view as? KeyCap, case .shortcut(let index) = cap.def.action else { return nil }
        return UIContextMenuConfiguration(identifier: nil, previewProvider: nil) { [weak self] _ in
            guard let self else { return nil }
            let current = self.shortcuts[index]
            func item(_ id: String, _ title: String) -> UIAction {
                UIAction(title: title, state: id == current ? .on : .off) { [weak self] _ in
                    guard let self else { return }
                    var s = self.shortcuts
                    s[index] = id
                    UserDefaults.standard.set(s, forKey: Self.shortcutsKey)
                    self.rebuild()
                }
            }
            let ctrl = UIMenu(title: "Control Keys", image: UIImage(systemName: "control"), children:
                "ABCDEFGHIJKLMNOPQRSTUVWXYZ".map { item("^\($0)", "Ctrl-\($0)") })
            let nav = UIMenu(title: "Navigation", options: .displayInline, children: [
                item("home", "Home"), item("end", "End"), item("pgup", "Page Up"), item("pgdn", "Page Down"), item("del", "Delete"),
                item("tab", "Tab"), item("esc", "Escape"),
            ])
            let clip = UIMenu(title: "Clipboard", options: .displayInline, children: [item("copy", "Copy"), item("paste", "Paste"), item("selectall", "Select All")])
            let reset = UIAction(title: "Reset Shortcuts", image: UIImage(systemName: "arrow.counterclockwise"), attributes: .destructive) { [weak self] _ in
                UserDefaults.standard.removeObject(forKey: Self.shortcutsKey)
                self?.rebuild()
            }
            return UIMenu(title: "Shortcut", children: [clip, nav, ctrl, reset])
        }
    }
}
