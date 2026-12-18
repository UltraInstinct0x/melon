import AppKit

/// The shell's end of agent browser control (docs/BROWSER-MCP.md). Agents reach the browser through Melon's MCP server in
/// the Core; the Core can't touch a page, so this long-polls it (`browser.next`) for the few things only the shell can do —
/// list/open/close/select tabs, evaluate script in a tab, take a screenshot — and answers each (`browser.respond`). Snapshots,
/// clicks and typing are script the Core builds and runs through `tab.eval`.
///
/// Only web pages are reachable: the Core never asks for Melon's own tool tabs, and this refuses them too.
@MainActor
final class BrowserAgentLink {
    static let shared = BrowserAgentLink()
    private let client = MelonClient()
    private var running = false

    func start() {
        guard !running else { return }
        running = true
        Task { await loop() }
    }

    private func loop() async {
        while running {
            do {
                let data = try await client.callRaw("browser.next", params: ["wait": 20_000], timeout: 40)
                guard let cmd = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                      let id = cmd["id"] as? String, let op = cmd["op"] as? String else { continue }   // an empty poll
                let args = cmd["args"] as? [String: Any] ?? [:]
                // Several commands can be in flight (a screenshot waits for the engine): answer each when it is done.
                Task { await self.answer(id: id, op: op, args: args) }
            } catch {
                // The Core isn't up yet, or it restarted: try again shortly.
                try? await Task.sleep(nanoseconds: 2_000_000_000)
            }
        }
    }

    private func answer(id: String, op: String, args: [String: Any]) async {
        let reply: [String: Any]
        do {
            reply = ["id": id, "ok": true, "result": try await run(op, args)]
        } catch {
            reply = ["id": id, "ok": false, "error": error.localizedDescription]
        }
        _ = await client.tryRaw("browser.respond", params: reply)
    }

    // MARK: - commands

    private struct Failure: LocalizedError {
        let message: String
        init(_ m: String) { message = m }
        var errorDescription: String? { message }
    }

    /// The window agents work in: the main (non-private) one. Agents never touch private windows.
    private var browser: BrowserModel? {
        MainWindowController.all.first { $0.role == .primary }?.browser
    }

    private func tab(_ args: [String: Any], _ b: BrowserModel) throws -> TabInfo {
        guard let s = args["tabId"] as? String, let id = UUID(uuidString: s), let t = b.info(id) else { throw Failure("No such tab.") }
        guard Self.isWeb(t) else { throw Failure("That isn't a web page.") }
        return t
    }

    /// Web pages only (not Melon's tools or settings, not other schemes).
    static func isWeb(_ t: TabInfo) -> Bool {
        t.kind == .web && !t.incognito && (t.url.isEmpty || t.url.hasPrefix("http://") || t.url.hasPrefix("https://") || t.url.hasPrefix("file:") || t.url == "about:blank")
    }

    private func run(_ op: String, _ args: [String: Any]) async throws -> Any {
        guard let b = browser else { throw Failure("Melon has no browser window open.") }
        switch op {
        case "tabs.list":
            return b.tabs.filter { Self.isWeb($0) }.map { t -> [String: Any] in
                ["id": t.id.uuidString, "title": t.title, "url": t.url, "spaceId": t.spaceId ?? "", "active": t.id == b.activeTabId, "loading": t.isLoading]
            }
        case "tab.open":
            guard let s = args["url"] as? String, let url = URL(string: s) else { throw Failure("Bad url.") }
            let fg = (args["foreground"] as? Bool) == true
            // A background tab, so the page the person is on stays where it is.
            let id = b.newTab(url: url, activate: fg)
            // Not on screen it would lay the page out in a zero-size view (a phone-width page, no viewport): give it the
            // size of the content area.
            if !fg, let h = b.host(for: id), h.view.frame.width < 50, let area = b.hostView?.bounds.size, area.width > 50 {
                h.view.setFrameSize(area)
            }
            return ["id": id.uuidString]
        case "tab.close":
            let t = try tab(args, b)
            b.closeTab(t.id)
            return [String: Any]()
        case "tab.select":
            b.select(try tab(args, b).id)
            return [String: Any]()
        case "tab.navigate":
            let t = try tab(args, b)
            guard let s = args["url"] as? String, let url = URL(string: s) else { throw Failure("Bad url.") }
            b.load(t.id, url)
            return [String: Any]()
        case "tab.back", "tab.forward", "tab.reload":
            let t = try tab(args, b)
            guard let h = b.host(for: t.id) else { throw Failure("The tab isn't loaded.") }
            if op == "tab.back" { h.goBack() } else if op == "tab.forward" { h.goForward() } else { h.reload() }
            return [String: Any]()
        case "tab.eval":
            let t = try tab(args, b)
            guard let h = b.host(for: t.id), let js = args["js"] as? String else { throw Failure("The tab isn't loaded.") }
            let gesture = (args["gesture"] as? Bool) == true
            let out: String? = await withCheckedContinuation { c in
                if gesture { h.evaluateJSWithGesture(js) { c.resume(returning: $0) } } else { h.evaluateJS(js) { c.resume(returning: $0) } }
            }
            guard let out, let data = out.data(using: .utf8),
                  let v = try? JSONSerialization.jsonObject(with: data, options: [.fragmentsAllowed]) else {
                return ["error": "The page didn't return a result (it may be loading, or the script threw)."]
            }
            return ["value": v]
        case "tab.screenshot":
            let t = try tab(args, b)
            guard let h = b.host(for: t.id), let engine = EngineBridge.shared.engine else { throw Failure("Screenshots aren't available.") }
            let scale = min(1, max(0.25, (args["scale"] as? Double) ?? 0.6))
            let widthPx = Int(max(200, h.view.bounds.width * (h.view.window?.backingScaleFactor ?? 2) * scale))
            func grab() async -> Data? {
                guard let snap = engine.snapshotPNG(for:maxPixelWidth:done:) else { return nil }
                return await withCheckedContinuation { c in snap(h.view, widthPx) { c.resume(returning: $0) } }
            }
            var png = b.activeTabId == t.id ? await grab() : nil
            if png == nil || png!.count < 200 {
                // Behind the tab in front, the page isn't being drawn: bring it to the front just for the picture, then put
                // the person back where they were.
                let before = b.activeTabId
                b.select(t.id)
                try? await Task.sleep(nanoseconds: 600_000_000)
                png = await grab()
                if let before, before != t.id { b.select(before) }
            }
            guard let png, png.count > 24 else { throw Failure("The tab couldn't be captured.") }
            // IHDR: width and height, big-endian, at bytes 16–23.
            let w = png.subdata(in: 16..<20).reduce(0) { ($0 << 8) | Int($1) }
            let hh = png.subdata(in: 20..<24).reduce(0) { ($0 << 8) | Int($1) }
            return ["png": png.base64EncodedString(), "width": w, "height": hh]
        default:
            throw Failure("Unknown command \(op).")
        }
    }
}
