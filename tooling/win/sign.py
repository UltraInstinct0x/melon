#!/usr/bin/env python3
"""Code signing for the Windows package, with Azure Artifact Signing through jsign. Called by sign.sh.

  sign.py package <folder>          apply signing-policy.json to a package folder: prune, sign (cache first), verify, report
  sign.py plan <folder>             say what `package` would do; changes nothing, contacts nothing
  sign.py file <file>...            sign single files (the Inno Setup installer), through the same cache
  sign.py import <unsigned> <signed>  seed the cache from a package and an already signed copy of it
  sign.py unknown <folder>          list preserved third-party files not yet in trusted-signatures.json (sha256 and path)

A signed file is cached under the SHA-256 of the unsigned file and a hash of the signing policy (signer, algorithm,
timestamp authority, jsign version). A cached file is used only after checking that it is the same program with our
signature and a timestamp on it. Credentials come from MELON_WIN_SIGN_CREDENTIALS and are only read when Azure is needed.
"""
import concurrent.futures as cf, datetime, hashlib, json, math, os, re, shutil, struct, subprocess, sys, time, urllib.error, urllib.parse, urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
JSIGN_VERSION = "7.7"
JSIGN_SHA256 = "61045bff112a523422fc0a8aa90b45c3606666608ad07b180809adc25dea4db1"
ALG = "SHA-256"
TSA = "http://timestamp.acs.microsoft.com"
NAME, URL = "Melon", "https://melon.surf"
CACHE = os.environ.get("MELON_SIGN_CACHE") or os.path.expanduser("~/.cache/melon-signing")
TOOLS = os.environ.get("MELON_TOOL_CACHE") or os.path.expanduser("~/.cache/melon-tools")
MONTHLY_QUOTA = 5000
EXECUTABLE = (".exe", ".dll", ".node", ".ps1", ".msi", ".sys", ".ocx", ".cpl", ".scr")
RFC3161_ATTR = bytes.fromhex("060a2b060104018237030301")  # OID 1.3.6.1.4.1.311.3.3.1
PS_MARK = b"# SIG # Begin signature block"

def die(msg):
    print("error: " + msg, file=sys.stderr); sys.exit(1)

def sha256(data):
    return hashlib.sha256(data).hexdigest()

def read(path):
    with open(path, "rb") as f: return f.read()

def pe_layout(b):
    """(checksum offset, certificate directory offset, certificate offset, certificate size), or None if not a PE."""
    if len(b) < 0x40 or b[:2] != b"MZ": return None
    pe = struct.unpack_from("<I", b, 0x3C)[0]
    if b[pe:pe + 4] != b"PE\0\0": return None
    opt = pe + 24
    magic = struct.unpack_from("<H", b, opt)[0]
    d = opt + (112 if magic == 0x20B else 96) + 32
    off, size = struct.unpack_from("<II", b, d)
    return opt + 64, d, off, size

def authentihash(b):
    """The digest an Authenticode signature covers: the file without its checksum, certificate entry and certificates."""
    ck, d, off, size = pe_layout(b)
    h = hashlib.sha256()
    end = off if size else len(b)
    h.update(b[:ck]); h.update(b[ck + 4:d]); h.update(b[d + 8:end])
    if not size: h.update(b"\0" * (-len(b) % 8))
    return h.digest()

def has_signature(b, path):
    if path.lower().endswith(".ps1"): return PS_MARK in b
    l = pe_layout(b)
    return bool(l and l[3])

def signer_needle():
    s = os.environ.get("MELON_WIN_SIGN_SUBJECT") or creds().get("subject", "")
    m = re.search(r"CN=([^,]+)", s)
    if not m: die("the credentials file needs a `subject` with a CN=, to recognise our own signatures")
    return m.group(1).strip().encode()

def check_ours(unsigned, signed, path):
    """None when `signed` is `unsigned` plus a timestamped signature of ours; otherwise what is wrong."""
    if path.lower().endswith(".ps1"):
        i = signed.find(PS_MARK)
        if i < 0: return "no signature block"
        if signed[:i].rstrip(b"\r\n") != unsigned.rstrip(b"\r\n"): return "the script text differs"
        import base64
        body = b"".join(l[2:].strip() for l in signed[i:].splitlines()[1:] if not l.startswith(b"# SIG # End"))
        try: blob = base64.b64decode(body)
        except ValueError: return "unreadable signature block"
    else:
        l = pe_layout(signed)
        if not l or not l[3]: return "no certificate table"
        if authentihash(signed) != authentihash(unsigned): return "the program's contents differ"
        blob = signed[l[2]:l[2] + l[3]]
        if authentihash(signed) not in blob: return "the signature is not over this file's SHA-256"
    if signer_needle() not in blob: return "not signed by Melon's signer"
    if RFC3161_ATTR not in blob: return "no RFC3161 timestamp"
    return None

_creds = None
def creds():
    global _creds
    if _creds is None:
        p = os.environ.get("MELON_WIN_SIGN_CREDENTIALS", "")
        if not os.path.isfile(p): die("set MELON_WIN_SIGN_CREDENTIALS to the signing credentials file")
        _creds = json.load(open(p))
    return _creds

def policy_id():
    c = creds()
    key = [JSIGN_VERSION, ALG, TSA, NAME, URL, c["endpoint"].rstrip("/"), c["account"], c["certificateProfile"], c.get("subject", "")]
    return sha256(json.dumps(key).encode())[:16]

def cache_path(digest):
    return os.path.join(CACHE, policy_id(), digest[:2], digest)

def cache_get(data, path):
    p = cache_path(sha256(data))
    if not os.path.isfile(p): return None
    signed = read(p)
    if check_ours(data, signed, path):
        os.remove(p); return None
    os.utime(p)
    return signed

def cache_put(data, signed):
    p = cache_path(sha256(data))
    os.makedirs(os.path.dirname(p), exist_ok=True)
    with open(p + ".part", "wb") as f: f.write(signed)
    os.replace(p + ".part", p)

def cache_prune(days=120):
    cutoff = time.time() - days * 86400
    for d, _, names in os.walk(CACHE):
        for n in names:
            p = os.path.join(d, n)
            if len(n) == 64 and os.path.getmtime(p) < cutoff: os.remove(p)

def usage_add(n):
    os.makedirs(CACHE, exist_ok=True)
    with open(os.path.join(CACHE, "usage.jsonl"), "a") as f:
        f.write(json.dumps({"at": datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds"), "signatures": n}) + "\n")

def usage_month():
    month = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m"); total = 0
    try:
        for line in open(os.path.join(CACHE, "usage.jsonl")):
            e = json.loads(line)
            if e["at"].startswith(month): total += e["signatures"]
    except FileNotFoundError: pass
    return total

def jsign_jar():
    jar = os.path.join(TOOLS, f"jsign-{JSIGN_VERSION}.jar")
    if not os.path.isfile(jar):
        os.makedirs(TOOLS, exist_ok=True)
        with urllib.request.urlopen(f"https://github.com/ebourg/jsign/releases/download/{JSIGN_VERSION}/jsign-{JSIGN_VERSION}.jar", timeout=120) as r:
            data = r.read()
        with open(jar + ".part", "wb") as f: f.write(data)
        os.replace(jar + ".part", jar)
    if sha256(read(jar)) != JSIGN_SHA256: die(f"{jar} is not the pinned jsign {JSIGN_VERSION}")
    return jar

def azure_token():
    c = creds()
    data = urllib.parse.urlencode({"grant_type": "client_credentials", "client_id": c["clientId"], "client_secret": c["clientSecret"], "scope": "https://codesigning.azure.net/.default"}).encode()
    for attempt in range(6):  # a build that took hours shouldn't fail on a moment without network
        try:
            with urllib.request.urlopen(f"https://login.microsoftonline.com/{c['tenantId']}/oauth2/v2.0/token", data, timeout=30) as r:
                return json.load(r)["access_token"]
        except urllib.error.HTTPError as e:
            if e.code < 500: die(f"Azure refused the sign-in, has the client secret expired? ({e})")
            err = e
        except OSError as e:
            err = e
        if attempt < 5:
            print(f"    Azure sign-in failed ({err}); trying again in 30 s", flush=True)
            time.sleep(30)
    die(f"Azure sign-in failed ({err})")

def sign_files(paths):
    """Signs `paths` in place, from the cache where possible. Returns (signed by Azure, reused from the cache)."""
    original = {p: read(p) for p in paths}
    misses, reused = {}, 0
    for p, data in original.items():
        hit = cache_get(data, p)
        if hit is not None:
            with open(p, "wb") as f: f.write(hit)
            reused += 1
        else:
            misses.setdefault((sha256(data), p.lower().endswith(".ps1")), []).append(p)
    if not misses: return 0, reused
    firsts = [ps[0] for ps in misses.values()]  # identical files are signed once
    jar, c = jsign_jar(), creds()
    env = dict(os.environ, MELON_SIGN_TOKEN=azure_token())
    endpoint = re.sub(r"^https://", "", c["endpoint"]).rstrip("/")
    workers = min(4, math.ceil(len(firsts) / 8))
    batches = [firsts[i::workers] for i in range(workers)]
    print(f"==> {len(firsts)} files to Azure in {workers} batch{'es' if workers > 1 else ''}", flush=True)
    def run(batch):
        return subprocess.run(["java", "-jar", jar, "--storetype", "TRUSTEDSIGNING", "--keystore", endpoint,
            "--storepass", "env:MELON_SIGN_TOKEN", "--alias", f"{c['account']}/{c['certificateProfile']}", "--alg", ALG,
            "--tsaurl", TSA, "--tsmode", "RFC3161", "--tsretries", "5", "--tsretrywait", "10", "--name", NAME, "--url", URL, *batch],
            env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    with cf.ThreadPoolExecutor(workers) as ex: results = list(ex.map(run, batches))
    # Everything that did get signed is cached before any failure is reported, so a retry doesn't pay for it again.
    spent, problems = 0, []
    for group in misses.values():
        p = group[0]; now = read(p); data = original[p]
        if now == data: problems.append(f"{p}: not signed"); continue
        spent += 1
        wrong = check_ours(data, now, p)
        if wrong: problems.append(f"{p}: {wrong}"); continue
        cache_put(data, now)
        for q in group[1:]:
            with open(q, "wb") as f: f.write(now)
            reused += 1
    usage_add(spent)
    for r in results:
        if r.returncode: problems.append(r.stdout.strip()[-1500:])
    if problems: die(f"signing failed ({spent} signatures were made and cached):\n" + "\n".join(problems[:15]))
    return spent, reused

def glob_re(pattern):
    out, i = "", 0
    while i < len(pattern):
        if pattern.startswith("**/", i): out += "(?:.*/)?"; i += 3
        elif pattern[i] == "*": out += "[^/]*"; i += 1
        else: out += re.escape(pattern[i]); i += 1
    return re.compile(out + r"\Z", re.I)

def classify(root):
    policy = json.load(open(os.path.join(HERE, "signing-policy.json")))
    rules = [(r["action"], [glob_re(m) for m in r["match"]]) for r in policy["rules"]
             if "onlyWith" not in r or os.path.isfile(os.path.join(root, r["onlyWith"]))]
    out = {"sign": [], "preserve": [], "unsigned": [], "remove": [], "unknown": []}
    for d, _, names in os.walk(root):
        for n in sorted(names):
            p = os.path.join(d, n)
            if os.path.islink(p) or not n.lower().endswith(EXECUTABLE): continue
            rel = os.path.relpath(p, root).replace(os.sep, "/")
            if n.lower().endswith((".exe", ".dll", ".node")):
                with open(p, "rb") as f:
                    if f.read(2) != b"MZ": continue  # another platform's addon: nothing Windows would run
            action = next((a for a, pats in rules if any(x.match(rel) for x in pats)), "unknown")
            out[action].append(rel)
    return out

def trusted():
    try: return json.load(open(os.path.join(HERE, "trusted-signatures.json")))
    except FileNotFoundError: return {}

def unknown_preserved(root, groups):
    t = trusted()
    return [(sha256(read(os.path.join(root, r))), r) for r in groups["preserve"] if sha256(read(os.path.join(root, r))) not in t]

def cmd_package(root, dry):
    g = classify(root)
    if g["unknown"]:
        die("these files match no rule in tooling/win/signing-policy.json; decide whether each is signed, preserved, unsigned or removed:\n  " + "\n  ".join(g["unknown"][:40]))
    bad = unknown_preserved(root, g)
    if bad:
        die("these third-party files are not ones whose signature was verified on Windows. Run: tooling/win/sign.sh --trust " + root + "\n  " + "\n  ".join(r for _, r in bad))
    paths = [os.path.join(root, r) for r in g["sign"]]
    if dry:
        hits = sum(1 for p in paths if cache_get(read(p), p) is not None)
        report(g, len(paths) - hits, hits, dry=True); return
    for r in g["remove"]: os.remove(os.path.join(root, r))
    spent, reused = sign_files(paths)
    for r in g["preserve"]:
        if sha256(read(os.path.join(root, r))) not in trusted(): die(f"{r} changed while signing")
    for p in paths:
        if not has_signature(read(p), p): die(f"{p} has no signature after signing")
    cache_prune()
    report(g, spent, reused)

def report(g, spent, reused, dry=False):
    used = usage_month() + (spent if dry else 0)
    print("==> code signing" + (" (plan only)" if dry else ""))
    print(f"    {'to sign with Azure' if dry else 'signed with Azure':28s}{spent:5d}")
    print(f"    {'reused from cache':28s}{reused:5d}")
    print(f"    {'kept (publisher-signed)':28s}{len(g['preserve']):5d}")
    print(f"    {'shipped unsigned':28s}{len(g['unsigned']):5d}")
    print(f"    {'not shipped':28s}{len(g['remove']):5d}")
    print(f"    Azure quota: {spent} this run; {used} of {MONTHLY_QUOTA} this month from this Mac's Melon builds")

def cmd_import(unsigned_root, signed_root):
    g = classify(unsigned_root); n = 0
    for r in g["sign"]:
        s = os.path.join(signed_root, r)
        if not os.path.isfile(s): continue
        data, signed = read(os.path.join(unsigned_root, r)), read(s)
        wrong = check_ours(data, signed, r)
        if wrong: print(f"  not imported: {r}: {wrong}"); continue
        cache_put(data, signed); n += 1
    print(f"imported {n} of {len(g['sign'])} signed files into the cache")

if __name__ == "__main__":
    a = sys.argv[1:]
    if len(a) == 2 and a[0] in ("package", "plan"): cmd_package(a[1], a[0] == "plan")
    elif len(a) >= 2 and a[0] == "file":
        spent, reused = sign_files(a[1:]); print(f"==> code signing: {spent} signed with Azure, {reused} reused from cache")
    elif len(a) == 3 and a[0] == "import": cmd_import(a[1], a[2])
    elif len(a) == 2 and a[0] == "unknown":
        for h, r in unknown_preserved(a[1], classify(a[1])): print(h, r)
    else: die(__doc__)
