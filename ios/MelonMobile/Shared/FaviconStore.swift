import CryptoKit
import MelonKit
import Observation
import UIKit
import WebKit

/// Sites' icons, kept on the device per host so a site seen once shows its icon at once, offline and after a relaunch.
/// They come from the pages themselves as they load (their `<link rel="icon">`), or for a site not opened here yet from
/// the site itself; never from a third-party favicon service.
@MainActor @Observable
final class FaviconStore {
    static let shared = FaviconStore()

    /// Goes up whenever an icon is added or dropped: views looking at the store read it again.
    private(set) var revision = 0

    @ObservationIgnored private let memory = NSCache<NSString, UIImage>()
    @ObservationIgnored private var saved: [String: Date]
    @ObservationIgnored private var fetching: Set<String> = []
    /// Sites that had no icon to give, or couldn't be reached: not asked again until this passes.
    @ObservationIgnored private var missedUntil: [String: Date] = [:]
    @ObservationIgnored private let directory: URL
    @ObservationIgnored private let session: URLSession

    private static let refreshAfter: TimeInterval = 14 * 86400
    private static let retryAfter: TimeInterval = 600
    private static let maxBytes = 2_000_000

    private init() {
        // Application Support, not Caches: iOS empties Caches when space runs low, and the icons would be fetched again.
        var dir = URL.applicationSupportDirectory.appending(path: "Favicons", directoryHint: .isDirectory)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        try? dir.setResourceValues(values)
        directory = dir
        var found: [String: Date] = [:]
        let files = (try? FileManager.default.contentsOfDirectory(at: dir, includingPropertiesForKeys: [.contentModificationDateKey])) ?? []
        for f in files where f.pathExtension == "png" {
            found[f.deletingPathExtension().lastPathComponent] = (try? f.resourceValues(forKeys: [.contentModificationDateKey]))?.contentModificationDate ?? .distantPast
        }
        saved = found
        let config = URLSessionConfiguration.ephemeral
        config.timeoutIntervalForRequest = 10
        config.timeoutIntervalForResource = 20
        config.httpMaximumConnectionsPerHost = 2
        session = URLSession(configuration: config)
        memory.countLimit = 400
    }

    /// The host an address's icon is kept under (nil: not a website this device would show an icon for).
    private static func host(_ url: URL?) -> String? {
        guard let url, let scheme = url.scheme?.lowercased(), scheme == "http" || scheme == "https",
              var host = url.host()?.lowercased(), !HostLocalURL.isHostLocal(url) else { return nil }
        if host.hasPrefix("www.") { host.removeFirst(4) }
        return host.isEmpty ? nil : host
    }

    private static func key(_ host: String) -> String {
        SHA256.hash(data: Data(host.utf8)).prefix(16).map { String(format: "%02x", $0) }.joined()
    }

    private func file(_ key: String) -> URL { directory.appending(path: key + ".png") }

    func image(for url: URL?) -> UIImage? {
        _ = revision
        guard let host = Self.host(url) else { return nil }
        let key = Self.key(host)
        if let hit = memory.object(forKey: key as NSString) { return hit }
        guard saved[key] != nil, let image = UIImage(contentsOfFile: file(key).path) else { return nil }
        memory.setObject(image, forKey: key as NSString)
        return image
    }

    /// Fetches the site's icon when there is none yet, or the one kept is old (which keeps showing meanwhile).
    func request(_ url: URL?) {
        guard let url, let host = Self.host(url) else { return }
        let key = Self.key(host)
        if let at = saved[key], Date.now.timeIntervalSince(at) < Self.refreshAfter { return }
        if let until = missedUntil[key], until > .now { return }
        guard fetching.insert(key).inserted else { return }
        Task {
            defer { fetching.remove(key) }
            if let png = await discover(url) { keep(png, key: key) } else { missedUntil[key] = .now + Self.retryAfter }
        }
    }

    /// A page finished loading in a tab (not a private one): its own icon links are the best word on its icon.
    func learn(from webView: WKWebView) {
        guard let url = webView.url, let host = Self.host(url) else { return }
        let key = Self.key(host)
        if let at = saved[key], Date.now.timeIntervalSince(at) < 86400 { return }
        let js = """
        Array.from(document.querySelectorAll('link[rel~="icon" i], link[rel="apple-touch-icon" i], link[rel="apple-touch-icon-precomposed" i]'))
          .map(l => [l.href, l.rel, l.getAttribute('sizes') || '', l.type || ''])
        """
        webView.evaluateJavaScript(js, in: nil, in: .defaultClient) { [weak self] result in
            guard let self, let rows = (try? result.get()) as? [[String]] else { return }
            let links = rows.compactMap { r -> URL? in
                guard r.count == 4, !r[3].contains("svg") else { return nil }
                return URL(string: r[0])
            }
            guard !links.isEmpty, self.fetching.insert(key).inserted else { return }
            Task {
                defer { self.fetching.remove(key) }
                if let png = await self.first(of: Self.ranked(links)) { self.keep(png, key: key) }
            }
        }
    }

    func clear() {
        for key in saved.keys { try? FileManager.default.removeItem(at: file(key)) }
        saved = [:]
        missedUntil = [:]
        memory.removeAllObjects()
        revision += 1
    }

    private func keep(_ png: Data, key: String) {
        guard let image = UIImage(data: png), (try? png.write(to: file(key), options: .atomic)) != nil else { return }
        saved[key] = .now
        missedUntil[key] = nil
        memory.setObject(image, forKey: key as NSString)
        revision += 1
    }

    /// Touch icons first (a proper bitmap at a good size), SVGs never (UIKit can't decode them from data).
    private static func ranked(_ links: [URL]) -> [URL] {
        let usable = links.filter { $0.pathExtension.lowercased() != "svg" }
        let touch = usable.filter { $0.lastPathComponent.lowercased().contains("apple-touch") }
        return touch + usable.filter { !touch.contains($0) }
    }

    private func discover(_ url: URL) async -> Data? {
        var root = URLComponents()
        root.scheme = url.scheme
        root.host = url.host()
        root.port = url.port
        root.path = "/"
        guard let home = root.url else { return nil }
        if let png = await icon(at: home.appending(path: "favicon.ico")) { return png }
        if let (data, response) = try? await session.data(from: home), data.count < Self.maxBytes {
            let html = String(decoding: data.prefix(512_000), as: UTF8.self)
            if let png = await first(of: Self.ranked(Self.iconLinks(in: html, base: response.url ?? home))) { return png }
        }
        return await icon(at: home.appending(path: "apple-touch-icon.png"))
    }

    static func iconLinks(in html: String, base: URL) -> [URL] {
        let tags = html.matches(of: /<link\b[^>]*>/.ignoresCase())
        return tags.compactMap { tag in
            let text = String(tag.output)
            guard let rel = text.firstMatch(of: /\brel\s*=\s*["']?([^"'>]+)/.ignoresCase())?.1.lowercased(),
                  rel.split(separator: " ").contains(where: { $0 == "icon" || $0.hasPrefix("apple-touch-icon") }),
                  let href = text.firstMatch(of: /\bhref\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s"'>]+))/.ignoresCase()),
                  let raw = href.1 ?? href.2 ?? href.3 else { return nil }
            return URL(string: raw.replacingOccurrences(of: "&amp;", with: "&"), relativeTo: base)?.absoluteURL
        }
    }

    private func first(of urls: [URL]) async -> Data? {
        for url in urls.prefix(4) {
            if let png = await icon(at: url) { return png }
        }
        return nil
    }

    /// The image at `url` as a small PNG, or nil when there isn't one there.
    private func icon(at url: URL) async -> Data? {
        let data: Data
        if url.scheme == "data" {
            guard let d = try? Data(contentsOf: url) else { return nil }
            data = d
        } else {
            guard url.scheme == "https" || url.scheme == "http", !HostLocalURL.isHostLocal(url),
                  let (d, response) = try? await session.data(from: url),
                  (response as? HTTPURLResponse)?.statusCode == 200 else { return nil }
            data = d
        }
        guard data.count < Self.maxBytes, let image = UIImage(data: data), image.size.width > 0, image.size.height > 0 else { return nil }
        let side = min(128, max(image.size.width, image.size.height) * image.scale)
        let k = side / max(image.size.width, image.size.height)
        let size = CGSize(width: image.size.width * k, height: image.size.height * k)
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        return UIGraphicsImageRenderer(size: size, format: format).pngData { _ in image.draw(in: CGRect(origin: .zero, size: size)) }
    }
}
