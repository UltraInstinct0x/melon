"""Writes a binary .rpm without rpmbuild (the release is made on a Mac, which has none).

    build_rpm(out_path, name=, version=, release=, arch=, summary=, description=, license=, url=,
              files=[RpmFile…], post=, postun=, preun=, requires=[…])

The result is the plain format rpm itself writes: a lead, a signature header (sizes and digests), the metadata header and a
gzip'd cpio (newc) payload with names like ./opt/melon/chrome. Verify with `rpm -qplv`, `rpm -K` and a scratch-root install on
a machine that has rpm (tooling/linux/rpm-check.sh).
"""
import gzip
import hashlib
import os
import struct
import tempfile
import time
from dataclasses import dataclass

# Header tag types
INT16, INT32, STRING, BIN, STRING_ARRAY, I18N = 3, 4, 6, 7, 8, 9

# Tags (rpmtag.h)
T = dict(
    HEADERI18NTABLE=100, SIGSIZE=1000, SIGMD5=1004, PAYLOADSIZE=1007, SHA1=269, SHA256=273,
    NAME=1000, VERSION=1001, RELEASE=1002, SUMMARY=1004, DESCRIPTION=1005, BUILDTIME=1006, BUILDHOST=1007, SIZE=1009,
    LICENSE=1014, GROUP=1016, URL=1020, OS=1021, ARCH=1022, FILESIZES=1028, FILEMODES=1030, FILERDEVS=1033,
    FILEMTIMES=1034, FILEDIGESTS=1035, FILELINKTOS=1036, FILEFLAGS=1037, FILEUSERNAME=1039, FILEGROUPNAME=1040,
    POSTIN=1024, PREUN=1025, POSTUN=1026, POSTINPROG=1086, POSTUNPROG=1088, PREUNPROG=1087,
    FILEVERIFYFLAGS=1045, REQUIREFLAGS=1048, REQUIRENAME=1049, REQUIREVERSION=1050, PROVIDENAME=1047, PROVIDEFLAGS=1112,
    PROVIDEVERSION=1113, FILEDEVICES=1095, FILEINODES=1096, FILELANGS=1097, DIRINDEXES=1116, BASENAMES=1117, DIRNAMES=1118,
    PAYLOADFORMAT=1124, PAYLOADCOMPRESSOR=1125, PAYLOADFLAGS=1126, FILEDIGESTALGO=5011, ENCODING=5062,
)
RPMSENSE_EQUAL, RPMSENSE_RPMLIB = 8, 1 << 24
RPMFILE_CONFIG, RPMFILE_NOREPLACE = 1 << 0, 1 << 4


@dataclass
class RpmFile:
    path: str            # absolute install path, e.g. /opt/melon/chrome
    mode: int            # full st_mode (type + permissions)
    src: str | None = None   # file to read (regular files)
    link: str | None = None  # symlink target
    config: bool = False     # %config(noreplace)


def _pad(n, a):
    return (-n) % a


def _header(entries, region_tag=None):
    """entries: list of (tag, type, value). Returns header bytes (magic, index, store)."""
    entries = sorted(entries, key=lambda e: e[0])
    store = bytearray()
    index = []
    for tag, typ, val in entries:
        if typ == INT16:
            store += b"\0" * _pad(len(store), 2)
            off = len(store); vals = val if isinstance(val, list) else [val]
            store += b"".join(struct.pack(">H", v & 0xFFFF) for v in vals); count = len(vals)
        elif typ == INT32:
            store += b"\0" * _pad(len(store), 4)
            off = len(store); vals = val if isinstance(val, list) else [val]
            store += b"".join(struct.pack(">I", v & 0xFFFFFFFF) for v in vals); count = len(vals)
        elif typ in (STRING, I18N):
            off = len(store); store += val.encode() + b"\0"; count = 1
        elif typ == BIN:
            off = len(store); store += val; count = len(val)
        elif typ == STRING_ARRAY:
            off = len(store); store += b"".join(s.encode() + b"\0" for s in val); count = len(val)
        else:
            raise ValueError(typ)
        index.append((tag, typ, off, count))
    if region_tag is not None:
        # The immutable region trailer: a 16-byte index entry stored at the end of the data, pointing back at the region.
        off = len(store)
        store += struct.pack(">IIiI", region_tag, 7, -(len(index) + 1) * 16, 16)
        index.insert(0, (region_tag, 7, off, 16))
    idx = b"".join(struct.pack(">IIII", *e) for e in index)
    return b"\x8e\xad\xe8\x01\0\0\0\0" + struct.pack(">II", len(index), len(store)) + idx + bytes(store)


def _cpio_newc(files, ino_start=1):
    """Yields cpio (newc) bytes for `files` (RpmFile with the order given)."""
    ino = ino_start
    for f in files:
        name = "." + f.path
        isdir = (f.mode & 0o170000) == 0o040000
        islink = (f.mode & 0o170000) == 0o120000
        if islink:
            data = f.link.encode()
        elif isdir:
            data = b""
        else:
            data = None
        size = len(data) if data is not None else os.path.getsize(f.src)
        nm = name.encode() + b"\0"
        mtime = int(os.path.getmtime(f.src)) if f.src else 0
        hdr = "070701" + "".join("%08x" % v for v in (
            ino, f.mode, 0, 0, 2 if isdir else 1, mtime, size, 0, 0, 0, 0, len(nm), 0))
        out = hdr.encode() + nm
        out += b"\0" * _pad(len(out), 4)
        yield out
        if data is not None:
            yield data
        else:
            with open(f.src, "rb") as fh:
                while True:
                    b = fh.read(1 << 20)
                    if not b:
                        break
                    yield b
        yield b"\0" * _pad(size, 4)
        ino += 1
    tr = b"070701" + b"".join(b"%08x" % v for v in (0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 11, 0)) + b"TRAILER!!!\0"
    yield tr + b"\0" * _pad(len(tr), 4)


def build_rpm(out, *, name, version, release, arch, summary, description, license, url, files,
              post="", postun="", preun="", requires=(), buildtime=None, host="melon"):
    buildtime = int(buildtime or time.time())
    files = sorted(files, key=lambda f: f.path)
    # Payload: gzip'd cpio, to a temp file (it is large).
    tmp = tempfile.NamedTemporaryFile(delete=False, dir=os.path.dirname(os.path.abspath(out)))
    raw_size = 0
    try:
        with gzip.GzipFile(fileobj=tmp, mode="wb", mtime=buildtime, compresslevel=6) as gz:
            for chunk in _cpio_newc(files):
                raw_size += len(chunk)
                gz.write(chunk)
        tmp.close()

        digests, sizes, modes, mtimes, linktos, flags, users = [], [], [], [], [], [], []
        total = 0
        for f in files:
            kind = f.mode & 0o170000
            if kind == 0o100000:
                h = hashlib.sha256()
                with open(f.src, "rb") as fh:
                    for b in iter(lambda: fh.read(1 << 20), b""):
                        h.update(b)
                digests.append(h.hexdigest()); s = os.path.getsize(f.src); sizes.append(s); total += s
            else:
                digests.append(""); sizes.append(len(f.link.encode()) if kind == 0o120000 else 0)
            modes.append(f.mode & 0xFFFF)
            mtimes.append(int(os.path.getmtime(f.src)) if f.src else buildtime)
            linktos.append(f.link or "")
            flags.append((RPMFILE_CONFIG | RPMFILE_NOREPLACE) if f.config else 0)
        dirnames, dirs_idx, basenames = [], [], []
        for f in files:
            d, b = os.path.split(f.path)
            d = d if d.endswith("/") else d + "/"
            if d not in dirnames:
                dirnames.append(d)
            dirs_idx.append(dirnames.index(d)); basenames.append(b)

        reqs = [("rpmlib(CompressedFileNames)", "3.0.4-1", RPMSENSE_RPMLIB | 0x0A),
                ("rpmlib(PayloadFilesHavePrefix)", "4.0-1", RPMSENSE_RPMLIB | 0x0A)]
        reqs += [(r, "", 0) for r in requires]
        n = len(files)
        ents = [
            (T["HEADERI18NTABLE"], STRING_ARRAY, ["C"]),
            (T["NAME"], STRING, name), (T["VERSION"], STRING, version), (T["RELEASE"], STRING, release),
            (T["SUMMARY"], I18N, summary), (T["DESCRIPTION"], I18N, description),
            (T["BUILDTIME"], INT32, [buildtime]), (T["BUILDHOST"], STRING, host), (T["SIZE"], INT32, [total]),
            (T["LICENSE"], STRING, license), (T["GROUP"], I18N, "Applications/Internet"), (T["URL"], STRING, url),
            (T["OS"], STRING, "linux"), (T["ARCH"], STRING, arch),
            (T["FILESIZES"], INT32, sizes), (T["FILEMODES"], INT16, modes), (T["FILERDEVS"], INT16, [0] * n),
            (T["FILEMTIMES"], INT32, mtimes), (T["FILEDIGESTS"], STRING_ARRAY, digests),
            (T["FILELINKTOS"], STRING_ARRAY, linktos), (T["FILEFLAGS"], INT32, flags),
            (T["FILEUSERNAME"], STRING_ARRAY, ["root"] * n), (T["FILEGROUPNAME"], STRING_ARRAY, ["root"] * n),
            (T["FILEVERIFYFLAGS"], INT32, [0xFFFFFFFF] * n), (T["FILEDEVICES"], INT32, [1] * n),
            (T["FILEINODES"], INT32, list(range(1, n + 1))), (T["FILELANGS"], STRING_ARRAY, [""] * n),
            (T["DIRINDEXES"], INT32, dirs_idx), (T["BASENAMES"], STRING_ARRAY, basenames),
            (T["DIRNAMES"], STRING_ARRAY, dirnames),
            (T["REQUIRENAME"], STRING_ARRAY, [r[0] for r in reqs]),
            (T["REQUIREVERSION"], STRING_ARRAY, [r[1] for r in reqs]),
            (T["REQUIREFLAGS"], INT32, [r[2] for r in reqs]),
            (T["PROVIDENAME"], STRING_ARRAY, [name]), (T["PROVIDEVERSION"], STRING_ARRAY, [f"{version}-{release}"]),
            (T["PROVIDEFLAGS"], INT32, [RPMSENSE_EQUAL]),
            (T["PAYLOADFORMAT"], STRING, "cpio"), (T["PAYLOADCOMPRESSOR"], STRING, "gzip"), (T["PAYLOADFLAGS"], STRING, "6"),
            (T["FILEDIGESTALGO"], INT32, [8]), (T["ENCODING"], STRING, "utf-8"),
        ]
        for tag, prog, body in ((T["POSTIN"], T["POSTINPROG"], post), (T["PREUN"], T["PREUNPROG"], preun), (T["POSTUN"], T["POSTUNPROG"], postun)):
            if body:
                ents.append((tag, STRING, body)); ents.append((prog, STRING, "/bin/sh"))
        header = _header(ents, region_tag=63)

        payload_len = os.path.getsize(tmp.name)
        sha256 = hashlib.sha256(header).hexdigest()
        sha1 = hashlib.sha1(header).hexdigest()
        md5 = hashlib.md5()
        md5.update(header)
        with open(tmp.name, "rb") as fh:
            for b in iter(lambda: fh.read(1 << 20), b""):
                md5.update(b)
        sig_ents = [
            (T["SIGSIZE"], INT32, [len(header) + payload_len]),
            (T["SIGMD5"], BIN, md5.digest()),
            (T["PAYLOADSIZE"], INT32, [raw_size]),
            (T["SHA1"], STRING, sha1),
            (T["SHA256"], STRING, sha256),
        ]
        sig = _header(sig_ents, region_tag=62)
        sig += b"\0" * _pad(len(sig), 8)

        archnum = 12 if arch == "aarch64" else 1
        lead = struct.pack(">IBBHH66sHH16s", 0xEDABEEDB, 3, 0, 0, archnum, (f"{name}-{version}-{release}").encode()[:65], 1, 5, b"")
        with open(out, "wb") as o:
            o.write(lead); o.write(sig); o.write(header)
            with open(tmp.name, "rb") as fh:
                for b in iter(lambda: fh.read(1 << 20), b""):
                    o.write(b)
    finally:
        try:
            os.unlink(tmp.name)
        except FileNotFoundError:
            pass
    return out
