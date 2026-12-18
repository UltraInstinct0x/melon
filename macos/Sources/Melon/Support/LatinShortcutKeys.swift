import AppKit

/// Keyboard shortcuts that work in any keyboard layout. With a layout that has no Latin letters (Arabic, Hebrew, Russian,
/// Greek, Thai…) a ⌘ or ⌃ key press reports a letter of that script, so ⌘C, ⌘T, ⌘W, ⌘L (the menu's key equivalents and
/// Melon's own shortcut handling, which both compare letters) matched nothing. Such a press is handed on as the same
/// physical key on a US layout: the shortcut is the key's place, not the letter printed on it. Typing is untouched
/// (only presses with ⌘ or ⌃ held are changed), and a layout that does have Latin letters is left alone.
@MainActor
enum LatinShortcutKeys {
    private static var monitor: Any?

    static func install() {
        guard monitor == nil else { return }
        monitor = NSEvent.addLocalMonitorForEvents(matching: .keyDown) { e in
            latinized(e) ?? e
        }
    }

    /// The key position (kVK_ANSI_*) → the US-layout character.
    private static let us: [UInt16: (plain: String, shifted: String)] = [
        0: ("a", "A"), 11: ("b", "B"), 8: ("c", "C"), 2: ("d", "D"), 14: ("e", "E"), 3: ("f", "F"), 5: ("g", "G"),
        4: ("h", "H"), 34: ("i", "I"), 38: ("j", "J"), 40: ("k", "K"), 37: ("l", "L"), 46: ("m", "M"), 45: ("n", "N"),
        31: ("o", "O"), 35: ("p", "P"), 12: ("q", "Q"), 15: ("r", "R"), 1: ("s", "S"), 17: ("t", "T"), 32: ("u", "U"),
        9: ("v", "V"), 13: ("w", "W"), 7: ("x", "X"), 16: ("y", "Y"), 6: ("z", "Z"),
        18: ("1", "!"), 19: ("2", "@"), 20: ("3", "#"), 21: ("4", "$"), 23: ("5", "%"), 22: ("6", "^"), 26: ("7", "&"),
        28: ("8", "*"), 25: ("9", "("), 29: ("0", ")"), 27: ("-", "_"), 24: ("=", "+"), 33: ("[", "{"), 30: ("]", "}"),
        42: ("\\", "|"), 41: (";", ":"), 39: ("'", "\""), 43: (",", "<"), 47: (".", ">"), 44: ("/", "?"), 50: ("`", "~"),
    ]

    static func latinized(_ e: NSEvent) -> NSEvent? {
        let mods = e.modifierFlags.intersection(.deviceIndependentFlagsMask)
        guard mods.contains(.command) || mods.contains(.control) else { return nil }
        guard let typed = e.charactersIgnoringModifiers, let first = typed.unicodeScalars.first, !first.isASCII,
              let key = us[e.keyCode] else { return nil }
        let shift = mods.contains(.shift)
        return NSEvent.keyEvent(with: .keyDown, location: e.locationInWindow, modifierFlags: e.modifierFlags,
                                timestamp: e.timestamp, windowNumber: e.windowNumber, context: nil,
                                characters: shift ? key.shifted : key.plain, charactersIgnoringModifiers: key.plain,
                                isARepeat: e.isARepeat, keyCode: e.keyCode)
    }
}
