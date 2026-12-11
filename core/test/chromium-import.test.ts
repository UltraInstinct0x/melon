import assert from "node:assert/strict";
import { createCipheriv, createHash, pbkdf2Sync } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { openSqlite } from "../src/remote/db.js";
import { decryptLinux, decryptWindows, findBrowsers, firefoxLoginsStore, firefoxProfileDir, knownBrowsers, parseBookmarks, parseCsv, parsePasswordsCsv, readChromium, readExtensions, readFirefoxCookies, type ChromiumBrowser } from "../src/modules/chromiumImport.js";

const webkit = (ms: number) => String((ms + 11_644_473_600_000) * 1000);

test("bookmarks: the bar is the toolbar, folders keep their path, non-web links are left out", () => {
  const b = parseBookmarks(
    JSON.stringify({
      roots: {
        bookmark_bar: { type: "folder", children: [{ type: "url", name: "Mail", url: "https://mail.example/", date_added: webkit(1_700_000_000_000) }, { type: "folder", name: "Dev", children: [{ type: "url", name: "Docs", url: "https://docs.example/" }] }] },
        other: { type: "folder", children: [{ type: "url", name: "Settings", url: "chrome://settings" }, { type: "url", name: "Misc", url: "http://misc.example/" }] },
      },
    }),
  );
  assert.deepEqual(b.map((x) => [x.title, x.path, x.inToolbar]), [["Mail", [], true], ["Docs", ["Dev"], true], ["Misc", ["Other bookmarks"], false]]);
  assert.equal(b[0]!.added, 1_700_000_000_000);
});

test("Linux v10/v11 and Windows v10 logins decrypt; v20 is not readable", () => {
  const k = pbkdf2Sync("peanuts", "saltysalt", 1, 16, "sha1");
  const c = createCipheriv("aes-128-cbc", k, Buffer.alloc(16, 0x20));
  const blob = Buffer.concat([Buffer.from("v10"), c.update("hunter2", "utf8"), c.final()]);
  assert.equal(decryptLinux(blob, { v10: k }), "hunter2");
  assert.equal(decryptLinux(Buffer.concat([Buffer.from("v11"), blob.subarray(3)]), { v10: k }), null, "v11 with no keyring key");
  const key = Buffer.alloc(32, 7);
  const nonce = Buffer.alloc(12, 3);
  const g = createCipheriv("aes-256-gcm", key, nonce);
  const ct = Buffer.concat([g.update("s3cret", "utf8"), g.final()]);
  assert.equal(decryptWindows(Buffer.concat([Buffer.from("v10"), nonce, ct, g.getAuthTag()]), key), "s3cret");
  assert.equal(decryptWindows(Buffer.concat([Buffer.from("v20"), nonce, ct, g.getAuthTag()]), key), null);
});

test("profiles are found from Local State and snap/flatpak folders, and a profile is read end to end", () => {
  const home = mkdtempSync(join(tmpdir(), "melon-chrome-"));
  try {
    const dir = join(home, "snap", "chromium", "common", "chromium");
    mkdirSync(join(dir, "Default"), { recursive: true });
    mkdirSync(join(dir, "Profile 1"), { recursive: true });
    writeFileSync(join(dir, "Local State"), JSON.stringify({ profile: { info_cache: { Default: { name: "Person 1" }, "Profile 1": { name: "Work" }, Gone: { name: "x" } } } }));
    mkdirSync(join(home, ".var", "app", "com.brave.Browser", "config", "BraveSoftware", "Brave-Browser", "Default"), { recursive: true });
    writeFileSync(join(home, ".var", "app", "com.brave.Browser", "config", "BraveSoftware", "Brave-Browser", "Default", "Preferences"), "{}");
    const found = findBrowsers({ home, platform: "linux" });
    assert.deepEqual(found.map((f) => [f.id, f.profiles.map((p) => p.name)]), [["chromium", ["Person 1", "Work"]], ["brave", ["Default"]]]);

    const p = join(dir, "Default");
    writeFileSync(join(p, "Bookmarks"), JSON.stringify({ roots: { bookmark_bar: { type: "folder", children: [{ type: "url", name: "A", url: "https://a.example/" }] } } }));
    const h = openSqlite(join(p, "History"));
    h.exec("CREATE TABLE urls (id INTEGER PRIMARY KEY, url TEXT, title TEXT, visit_count INTEGER, typed_count INTEGER, last_visit_time INTEGER, hidden INTEGER)");
    h.prepare("INSERT INTO urls (url, title, visit_count, typed_count, last_visit_time, hidden) VALUES (?,?,?,?,?,?)").run("https://a.example/", "A", 3, 1, webkit(1_700_000_000_000), 0);
    h.prepare("INSERT INTO urls (url, title, visit_count, typed_count, last_visit_time, hidden) VALUES (?,?,?,?,?,?)").run("chrome://flags", "Flags", 1, 0, webkit(1_700_000_000_000), 0);
    h.close();
    const l = openSqlite(join(p, "Login Data"));
    l.exec("CREATE TABLE logins (origin_url TEXT, action_url TEXT, username_element TEXT, username_value TEXT, password_element TEXT, password_value BLOB, signon_realm TEXT, blacklisted_by_user INTEGER)");
    const k = pbkdf2Sync("peanuts", "saltysalt", 1, 16, "sha1");
    const c = createCipheriv("aes-128-cbc", k, Buffer.alloc(16, 0x20));
    const enc = Buffer.concat([Buffer.from("v10"), c.update("pw1", "utf8"), c.final()]);
    l.prepare("INSERT INTO logins VALUES (?,?,?,?,?,?,?,?)").run("https://a.example/login", "https://a.example/go", "u", "ann", "p", enc, "https://a.example/", 0);
    l.prepare("INSERT INTO logins VALUES (?,?,?,?,?,?,?,?)").run("https://b.example/", "", "u", "bob", "p", Buffer.concat([Buffer.from("v20"), Buffer.alloc(40)]), "https://b.example/", 0);
    l.close();

    const b = knownBrowsers({ home, platform: "linux" }).find((x) => x.id === "chromium" && x.dir === dir) as ChromiumBrowser;
    const r = readChromium(b, "Default", ["favorites", "history", "passwords"]);
    assert.equal(r.bookmarks?.length, 1);
    assert.deepEqual(r.history?.map((x) => [x.url, x.visits, x.typed, x.last]), [["https://a.example/", 3, 1, 1_700_000_000_000]], "chrome:// pages are left out");
    assert.deepEqual(r.passwords?.map((x) => [x.origin, x.username, x.password]), [["https://a.example/login", "ann", "pw1"]]);
    assert.equal(r.passwordsSkipped?.count, 1);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("cookies: Chromium's are decrypted without the host hash, Firefox's are read from the named profile", () => {
  const home = mkdtempSync(join(tmpdir(), "melon-cookies-"));
  try {
    const dir = join(home, ".config", "google-chrome");
    mkdirSync(join(dir, "Default", "Network"), { recursive: true });
    const db = openSqlite(join(dir, "Default", "Network", "Cookies"));
    db.exec("CREATE TABLE meta (key TEXT, value TEXT); CREATE TABLE cookies (host_key TEXT, path TEXT, name TEXT, value TEXT, encrypted_value BLOB, expires_utc INTEGER, has_expires INTEGER, is_secure INTEGER, is_httponly INTEGER, samesite INTEGER)");
    db.prepare("INSERT INTO meta VALUES ('version', '24')").run();
    const c = createCipheriv("aes-128-cbc", pbkdf2Sync("peanuts", "saltysalt", 1, 16, "sha1"), Buffer.alloc(16, 0x20));
    const plain = Buffer.concat([createHash("sha256").update(".a.example").digest(), Buffer.from("token")]);
    const add = db.prepare("INSERT INTO cookies VALUES (?,?,?,?,?,?,?,?,?,?)");
    add.run(".a.example", "/", "sid", "", Buffer.concat([Buffer.from("v10"), c.update(plain), c.final()]), webkit(4_000_000_000_000), 1, 1, 1, 1);
    add.run("b.example", "/", "old", "gone", Buffer.alloc(0), webkit(1_000_000_000_000), 1, 0, 0, -1);
    db.close();
    const b = knownBrowsers({ home, platform: "linux" }).find((x) => x.dir === dir) as ChromiumBrowser;
    assert.deepEqual(readChromium(b, "Default", ["cookies"]).cookies, [{ host: ".a.example", path: "/", name: "sid", value: "token", secure: true, httpOnly: true, expires: 4_000_000_000_000, sameSite: "lax" }]);

    const ff = join(home, ".mozilla", "firefox");
    mkdirSync(join(ff, "one.default"), { recursive: true });
    mkdirSync(join(ff, "two.work"), { recursive: true });
    writeFileSync(join(ff, "profiles.ini"), "[Profile1]\nName=work\nIsRelative=1\nPath=two.work\n\n[Profile0]\nName=default\nIsRelative=1\nPath=one.default\nDefault=1\n");
    for (const [p, value] of [["one.default", "first"], ["two.work", "second"]] as const) {
      const f = openSqlite(join(ff, p, "cookies.sqlite"));
      f.exec("CREATE TABLE moz_cookies (originAttributes TEXT, host TEXT, path TEXT, name TEXT, value TEXT, expiry INTEGER, isSecure INTEGER, isHttpOnly INTEGER, sameSite INTEGER)");
      f.prepare("INSERT INTO moz_cookies VALUES ('', 'c.example', '/', 'k', ?, 4000000000, 0, 0, 0)").run(value);
      f.prepare("INSERT INTO moz_cookies VALUES ('^userContextId=2', 'c.example', '/', 'k', 'container', 4000000000, 0, 0, 0)").run();
      f.close();
    }
    const env = { home, platform: "linux" as const };
    const read = (name: string) => readFirefoxCookies(firefoxProfileDir(name, env)!, home).map((x) => [x.value, x.expires, x.sameSite]);
    assert.deepEqual(read("work"), [["second", 4_000_000_000_000, "none"]]);
    assert.deepEqual(read("unknown"), [["first", 4_000_000_000_000, "none"]]);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("extensions: the enabled Web Store ones, named from their own locale", () => {
  const dir = mkdtempSync(join(tmpdir(), "melon-ext-"));
  try {
    const id = (c: string) => c.repeat(32);
    const kept = { from_webstore: true, location: 1 };
    writeFileSync(
      join(dir, "Secure Preferences"),
      JSON.stringify({
        extensions: {
          settings: {
            [id("a")]: { ...kept, manifest: { name: "Zed" } },
            [id("b")]: kept, // the manifest only in its folder, with a translated name
            [id("c")]: { ...kept, disable_reasons: [1], manifest: { name: "Off" } },
            [id("d")]: { ...kept, state: 0, manifest: { name: "Off too" } },
            [id("e")]: { from_webstore: false, location: 4, manifest: { name: "Unpacked" } },
            [id("f")]: { ...kept, manifest: { name: "Theme", theme: {} } },
            [id("g")]: { ...kept, was_installed_by_default: true, manifest: { name: "Preinstalled" } },
          },
        },
      }),
    );
    const files = join(dir, "Extensions", id("b"), "1.0_0");
    mkdirSync(join(files, "_locales", "en"), { recursive: true });
    writeFileSync(join(files, "manifest.json"), JSON.stringify({ name: "__MSG_appName__", default_locale: "en" }));
    writeFileSync(join(files, "_locales", "en", "messages.json"), JSON.stringify({ appname: { message: "Blocker" } }));
    assert.deepEqual(readExtensions(dir), [
      { id: id("b"), name: "Blocker" },
      { id: id("a"), name: "Zed" },
    ]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a passwords file: Chrome's, Firefox's and Apple's columns, quotes, a byte order mark, basic-auth logins and duplicates", () => {
  const chrome = '\ufeffname,url,username,password,note\r\nExample,https://example.com/login#top,ann,"p,""w""\nd",\r\nBare,mail.example.org,bob,secret2,\r\nApp,android://abc@com.app/,cy,x,\r\nBlank,https://blank.example/,dee,,\r\nExample,https://example.com/login,ann,"p,""w""\nd",\r\n';
  const r = parsePasswordsCsv(chrome);
  assert.deepEqual(r.logins.map((l) => [l.origin, l.username, l.password, l.realm]), [
    ["https://example.com/login", "ann", 'p,"w"\nd', "https://example.com/"],
    ["https://mail.example.org/", "bob", "secret2", "https://mail.example.org/"],
  ]);
  assert.equal(r.skipped, 2);
  const firefox = 'url,username,password,httpRealm,formActionOrigin,guid,timeCreated\nhttps://a.example,u,pw,,https://a.example,{1},1\nhttps://router.example,admin,pw2,Router,,{2},1\n';
  const f = parsePasswordsCsv(firefox);
  assert.deepEqual(f.logins.map((l) => [l.origin, l.action]), [["https://a.example/", "https://a.example"]]);
  assert.equal(f.skipped, 1, "the basic-auth login is left out");
  const apple = "Title,URL,Username,Password,Notes,OTPAuth\nSite,https://s.example/,me,pw3,,\n";
  assert.equal(parsePasswordsCsv(apple).logins[0]!.password, "pw3");
  assert.throws(() => parsePasswordsCsv("a,b\n1,2\n"), /passwords file/);
  assert.deepEqual(parseCsv('a,"b\r\nc",d\n'), [["a", "b\r\nc", "d"]]);
});

test("a Firefox profile's logins: logins.json is Chrome's importer's, logins.db (application-services) is counted for the export route", () => {
  const dir = mkdtempSync(join(tmpdir(), "melon-ffl-"));
  try {
    assert.deepEqual(firefoxLoginsStore(dir, dir), { store: "none", count: 0 });
    const db = openSqlite(join(dir, "logins.db"));
    db.exec("CREATE TABLE loginsL (id INTEGER PRIMARY KEY, origin TEXT); CREATE TABLE loginsM (id INTEGER PRIMARY KEY, origin TEXT)");
    db.prepare("INSERT INTO loginsL (origin) VALUES ('https://a.example')").run();
    db.prepare("INSERT INTO loginsL (origin) VALUES ('https://b.example')").run();
    db.close();
    assert.deepEqual(firefoxLoginsStore(dir, dir), { store: "db", count: 2 });
    writeFileSync(join(dir, "logins.json"), "{}");
    assert.equal(firefoxLoginsStore(dir, dir).store, "json");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
