/**
 * A Space's window background, as macOS's SpaceBackground (macos/Sources/Melon/UI/ChromeLook.swift) and the frame colors
 * of its Theme: the same stored string, the same colors from the same formulas, so a Space looks the same on both.
 *
 * Flat is an opaque tone (or a lit two-color mesh when a second color is set) under film grain; Glass is the desktop
 * blurred through the window, tinted by the Space's color as strongly as See-through leaves it.
 */
import { useSyncExternalStore } from "react";
import { glassOverlay, type Backdrop } from "./glassMaterial.js";

export type BackgroundStyle = "flat" | "glass";
export type BackgroundTone = "dark" | "light";

export interface SpaceBackground {
  style: BackgroundStyle;
  tone: BackgroundTone;
  /** Flat: film-grain strength, 0…1. */
  noise: number;
  /** Glass: how much of the desktop shows through, 0…1 (the rest is the color's tint). */
  seeThrough: number;
}

export const DEFAULT_BACKGROUND: SpaceBackground = { style: "flat", tone: "dark", noise: 0.5, seeThrough: 0.5 };

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

/** The stored string (`"glass light noise=0.50 see=0.62"`); the single words older versions stored map onto the nearest. */
export function parseBackground(raw: string | null | undefined): SpaceBackground | undefined {
  const words = raw?.trim().split(/\s+/).filter(Boolean) ?? [];
  if (!words.length) return undefined;
  const bg: SpaceBackground = { ...DEFAULT_BACKGROUND };
  switch (words[0]) {
    case "flat":
    case "noise":
    case "gradient":
    case "midnight":
      bg.style = "flat";
      break;
    case "paper":
      bg.style = "flat";
      bg.tone = "light";
      break;
    case "glass":
    case "aurora":
      bg.style = "glass";
      break;
    default:
      return undefined;
  }
  for (const w of words.slice(1)) {
    const [k, v] = w.split("=", 2);
    if (v === undefined && (k === "dark" || k === "light")) bg.tone = k;
    else if (v !== undefined && !Number.isNaN(Number(v))) {
      if (k === "noise") bg.noise = clamp01(Number(v));
      if (k === "see") bg.seeThrough = clamp01(Number(v));
    }
  }
  return bg;
}

export const backgroundString = (bg: SpaceBackground) =>
  `${bg.style} ${bg.tone} noise=${bg.noise.toFixed(2)} see=${bg.seeThrough.toFixed(2)}`;

/** What actually renders: Glass falls back to Flat in the same tone under Reduce Transparency (Accessibility.swift:143-149). */
export const effectiveBackground = (bg: SpaceBackground, reducedTransparency: boolean): SpaceBackground =>
  reducedTransparency && bg.style === "glass" ? { ...bg, style: "flat" } : bg;

const transparencyQuery = () => window.matchMedia("(prefers-reduced-transparency: reduce)");
/** Windows' "Transparency effects" off (prefers-reduced-transparency), followed live as macOS's Reduce Transparency is. */
export function useReducedTransparency(): boolean {
  return useSyncExternalStore(
    (changed) => {
      const q = transparencyQuery();
      q.addEventListener("change", changed);
      return () => q.removeEventListener("change", changed);
    },
    () => transparencyQuery().matches,
  );
}

/** The grain layer's opacity (overlay blend); Glass is the desktop itself, so it has none. */
export const grainOpacity = (bg: SpaceBackground) => (bg.style === "flat" ? bg.noise * 0.5 * (bg.tone === "light" ? 1 : 0.75) : 0);

/** The side of macOS's grain tile, in its pixels and on screen: 768 specks over 384 points (Theme.makeGrain). */
const GRAIN_PIXELS = 768;
const GRAIN_POINTS = GRAIN_PIXELS / 2;

/** Theme.makeGrain's tile, speck for speck: opaque Gaussian grey around mid-grey (sd 38) from its seeded SplitMix64, so
 *  in overlay it adds texture and leaves the mean tone alone. */
function macGrain(): Uint8Array {
  // The 64-bit state and mixes as 16-bit limbs in locals, least significant first (BigInt or arrays stall the first frame).
  let s0 = 0x7c15, s1 = 0x7f4a, s2 = 0x79b9, s3 = 0x9e37;
  const next = () => {
    let t = s0 + 0x7c15;
    s0 = t & 0xffff;
    t = (t >>> 16) + s1 + 0x7f4a;
    s1 = t & 0xffff;
    t = (t >>> 16) + s2 + 0x79b9;
    s2 = t & 0xffff;
    s3 = ((t >>> 16) + s3 + 0x9e37) & 0xffff;
    // z = (state ^ state >> 30) × 0xBF58476D1CE4E5B9
    let a = s0 ^ (((s1 >>> 14) | (s2 << 2)) & 0xffff), b = s1 ^ (((s2 >>> 14) | (s3 << 2)) & 0xffff), c = s2 ^ (s3 >>> 14), d = s3;
    t = a * 0xe5b9;
    let z0 = t & 0xffff;
    t = ((t / 0x10000) | 0) + a * 0x1ce4 + b * 0xe5b9;
    let z1 = t & 0xffff;
    t = ((t / 0x10000) | 0) + a * 0x476d + b * 0x1ce4 + c * 0xe5b9;
    let z2 = t & 0xffff;
    let z3 = (((t / 0x10000) | 0) + a * 0xbf58 + b * 0x476d + c * 0x1ce4 + d * 0xe5b9) & 0xffff;
    // z = (z ^ z >> 27) × 0x94D049BB133111EB
    a = z0 ^ (((z1 >>> 11) | (z2 << 5)) & 0xffff);
    b = z1 ^ (((z2 >>> 11) | (z3 << 5)) & 0xffff);
    c = z2 ^ (z3 >>> 11);
    d = z3;
    t = a * 0x11eb;
    z0 = t & 0xffff;
    t = ((t / 0x10000) | 0) + a * 0x1331 + b * 0x11eb;
    z1 = t & 0xffff;
    t = ((t / 0x10000) | 0) + a * 0x49bb + b * 0x1331 + c * 0x11eb;
    z2 = t & 0xffff;
    z3 = (((t / 0x10000) | 0) + a * 0x94d0 + b * 0x49bb + c * 0x1331 + d * 0x11eb) & 0xffff;
    // z ^ z >> 31; its top 53 bits as [0, 1).
    const r0 = z0 ^ (((z1 >>> 15) | (z2 << 1)) & 0xffff), r1 = z1 ^ (((z2 >>> 15) | (z3 << 1)) & 0xffff), r2 = z2 ^ (z3 >>> 15);
    return (z3 * 2 ** 37 + r2 * 2 ** 21 + r1 * 2 ** 5 + (r0 >>> 11)) / 2 ** 53;
  };
  const out = new Uint8Array(GRAIN_PIXELS * GRAIN_PIXELS);
  for (let i = 0; i < out.length; i++) {
    // Irwin–Hall (four uniforms) is close to Gaussian: soft film grain rather than harsh salt-and-pepper.
    const g = (next() + next() + next() + next() - 2) / 0.577;
    out[i] = Math.max(0, Math.min(255, Math.trunc(128 + g * 38)));
  }
  return out;
}

/** The tile area-averaged to `side` pixels: what a display coarser than the Mac's shows of it (at 1× each pixel is the
 *  mean of four specks, so the grain keeps its size in points and looks as fine as on the Mac). */
function resample(tile: Uint8Array, side: number): Uint8Array {
  const scale = GRAIN_PIXELS / side;
  const pass = (src: ArrayLike<number>, width: number, height: number) => {
    const dst = new Float32Array(side * height);
    for (let x = 0; x < side; x++) {
      const from = x * scale, to = from + scale;
      for (let i = Math.floor(from); i < Math.ceil(to); i++) {
        const weight = (Math.min(to, i + 1) - Math.max(from, i)) / scale;
        for (let y = 0; y < height; y++) dst[y * side + x] = dst[y * side + x]! + src[y * width + i]! * weight;
      }
    }
    // Transposed, so the second pass runs the other way and turns it back.
    const turned = new Float32Array(height * side);
    for (let y = 0; y < height; y++) for (let x = 0; x < side; x++) turned[x * height + y] = dst[y * side + x]!;
    return turned;
  };
  const out = pass(pass(tile, GRAIN_PIXELS, GRAIN_PIXELS), GRAIN_PIXELS, side);
  return Uint8Array.from(out, (v) => Math.round(v));
}

let grain: Uint8Array | undefined;
const grainTiles = new Map<number, string>();
/** Flat's film grain as macOS makes it, one tile pixel per device pixel at this display's scale. */
export function grainImage(): { url: string; size: string } {
  const side = Math.round(GRAIN_POINTS * Math.min(4, Math.max(1, globalThis.devicePixelRatio || 1)));
  const size = `${GRAIN_POINTS}px`;
  let url = grainTiles.get(side);
  if (url) return { url, size };
  const c = document.createElement("canvas");
  c.width = c.height = side;
  const ctx = c.getContext("2d");
  if (!ctx) return { url: "", size };
  grain ??= macGrain();
  const grey = side === GRAIN_PIXELS ? grain : resample(grain, side);
  const img = ctx.createImageData(side, side);
  for (let i = 0; i < grey.length; i++) {
    img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = grey[i]!;
    img.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  url = c.toDataURL();
  grainTiles.set(side, url);
  return { url, size };
}

let desktopBlurred = true;
/** Whether what shows through a Glass window is blurred (macOS, Windows acrylic, KWin, or the UI's own wallpaper blur). A
 *  window that is only see-through (GNOME has no blur-behind) keeps a stronger tint, or text over a busy window is unreadable. */
export function setDesktopBlurred(blurred: boolean) {
  desktopBlurred = blurred;
}

/** How strongly the tint covers the glass: the inverse of see-through, never fully clear or fully opaque. Where nothing blurs
 *  what is behind the window (GNOME, a Clear material) the tint keeps a legibility floor: text must hold over any window
 *  or wallpaper behind it, so See-through only softens it (0.98 down to 0.92), whatever the Space asks for. */
export const glassTint = (seeThrough: number) => (desktopBlurred ? 0.82 - 0.66 * seeThrough : 0.98 - 0.06 * seeThrough);

// ── Colors ────────────────────────────────────────────────────────────────────────────────────────────────────────

type RGB = [number, number, number];

/** A Space's color, or the neutral slate macOS uses when it has none. */
export function accentRGB(hex: string | null | undefined): RGB {
  const v = parseInt((hex ?? "").replace("#", ""), 16);
  const n = hex && !Number.isNaN(v) ? v : 0x6b7280;
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

// NSColor.blended mixes in Generic RGB (gamma 1.8, its own primaries), not sRGB: a plain sRGB mix comes out
// 3–5 levels darker than the Mac's frame. GI is linear Generic RGB → linear sRGB, measured from NSColorSpace.genericRGB.
type M3 = [RGB, RGB, RGB];
const GI: M3 = [
  [1.025242, -0.026545, 0.001304],
  [0.019401, 0.948009, 0.03259],
  [-0.001762, -0.001434, 1.003197],
];
const G: M3 = (() => {
  const [[a, b, c], [d, e, f], [g, h, i]] = GI;
  const A = e * i - f * h, B = f * g - d * i, C = d * h - e * g, det = a * A + b * B + c * C;
  const m: M3 = [[A, c * h - b * i, b * f - c * e], [B, a * i - c * g, c * d - a * f], [C, b * g - a * h, a * e - b * d]];
  return m.map((r) => r.map((x) => x / det) as RGB) as M3;
})();
const mul = (m: M3, v: RGB): RGB => m.map((r) => r[0] * v[0] + r[1] * v[1] + r[2] * v[2]) as RGB;
const lin = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const enc = (v: number) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);
const toGeneric = (c: RGB) => mul(G, c.map(lin) as RGB).map((v) => Math.max(0, v) ** (1 / 1.8)) as RGB;
const fromGeneric = (c: RGB) => mul(GI, c.map((v) => v ** 1.8) as RGB).map((v) => Math.min(1, Math.max(0, enc(v)))) as RGB;

/** NSColor.blended(withFraction:of:): `f` of the way from `a` to `b`, mixed in Generic RGB like AppKit. */
const blend = (a: RGB, b: RGB, f: number): RGB => {
  const x = toGeneric(a), y = toGeneric(b);
  return fromGeneric([x[0] + (y[0] - x[0]) * f, x[1] + (y[1] - x[1]) * f, x[2] + (y[2] - x[2]) * f]);
};

export const css = (c: RGB, alpha = 1) =>
  `rgb(${Math.round(c[0] * 255)} ${Math.round(c[1] * 255)} ${Math.round(c[2] * 255)}${alpha < 1 ? ` / ${(alpha * 100).toFixed(1)}%` : ""})`;

/** The frame tone: the accent over a near-black base (dark), or a little of it on paper (light). */
export function frameColor(accent: RGB, light: boolean): RGB {
  if (light) return blend([0xf5 / 255, 0xf3 / 255, 0xef / 255], accent, 0.2);
  return blend([0x12 / 255, 0x12 / 255, 0x14 / 255], accent, 0.66);
}

/** What fills a page's place until it has painted: the page card's own tone (near-black, or paper) with a touch of the Space's colour, so
 *  the wait is quiet and in the Space's tone, never a hole to the desktop. */
export function pageBackdropColor(accent: RGB, light: boolean): RGB {
  return light ? frameColor(accent, true) : blend([0x12 / 255, 0x12 / 255, 0x14 / 255], accent, 0.16);
}

/** InWindowPanel.glassTint's colour: the raised surface with 35 % of the Space colour, mixed like AppKit (Generic RGB). */
export const panelTint = (accent: RGB, light: boolean): RGB =>
  blend(light ? [0xfb / 255, 0xfa / 255, 0xf8 / 255] : [0x23 / 255, 0x23 / 255, 0x27 / 255], accent, 0.35);

/** Glass's tint color: the frame tone leaning dark (so light text holds over a bright desktop) or pale. */
export const glassInk = (accent: RGB, light: boolean): RGB =>
  blend(frameColor(accent, light), light ? [1, 1, 1] : [0, 0, 0], light ? 0.25 : 0.45);

/** What the frame really looks like: Glass is mostly its blurred backdrop, with the color as strong as See-through leaves. */
export function visibleFrame(accent: RGB, bg: SpaceBackground): RGB {
  if (bg.style !== "glass") return frameColor(accent, bg.tone === "light");
  const backdrop: RGB = bg.tone === "light" ? [0.9, 0.9, 0.91] : [0.16, 0.16, 0.17];
  return blend(backdrop, glassInk(accent, bg.tone === "light"), glassTint(bg.seeThrough));
}

/** Whether text on this frame should be dark, by the luma of what's really visible. */
export function inkIsDark(accent: RGB, bg: SpaceBackground): boolean {
  const c = visibleFrame(accent, bg);
  return 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2] > 0.6;
}

function toHSB([r, g, b]: RGB): [number, number, number] {
  const max = Math.max(r, g, b);
  const d = max - Math.min(r, g, b);
  let h = 0;
  if (d) h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [(((h / 6) % 1) + 1) % 1, max ? d / max : 0, max];
}

/** NSColor(calibratedHue:saturation:brightness:) in sRGB: the HSB is taken in Generic RGB, as AppKit does. */
function fromHSB(h: number, s: number, v: number): RGB {
  const f = (n: number) => {
    const k = (n + h * 6) % 6;
    return v - v * s * Math.max(0, Math.min(k, 4 - k, 1));
  };
  return fromGeneric([f(5), f(3), f(1)]);
}

/** Darkens until relative luminance is at or below `limit`, so a yellow and a blue feel equally deep. */
function cappedLuminance(c: RGB, limit: number): RGB {
  const lin = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  for (let i = 0; i < 24; i++) {
    if (0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2]) <= limit) break;
    c = [c[0] * 0.96, c[1] * 0.96, c[2] * 0.96];
  }
  return c;
}

/** The lit two-color surface's palette (Theme.meshPalette): a base and three lights derived from the colors. */
export function meshPalette(hex: string | null | undefined, hex2: string | null | undefined, light: boolean) {
  const [h, s] = toHSB(accentRGB(hex));
  const neutral = s < 0.14;
  const hsb = (dh: number, sat: number, bri: number) => fromHSB((((h + dh) % 1) + 1) % 1, sat, bri);
  const second = hex2 ? toHSB(accentRGB(hex2)) : undefined;
  const far = (sat: number, bri: number) =>
    second ? fromHSB(second[0], sat * (second[1] < 0.14 ? second[1] / Math.max(sat, 0.01) : 1), bri) : undefined;
  if (light) {
    const sat = neutral ? s * 0.5 : 0.22;
    return {
      base: hsb(0, sat * 0.35, 0.965),
      primary: hsb(0, sat, 0.93),
      warm: far(sat * 0.8, 0.96) ?? hsb(0.08, sat * 0.8, 0.96),
      cool: far(sat, 0.92) ?? hsb(-0.09, sat * 0.8, 0.93),
    };
  }
  const sat = neutral ? s : Math.min(0.86, Math.max(0.52, s * 1.3));
  const warm = far(sat * 0.9, 0.5);
  const cool = far(sat, 0.7);
  return {
    base: cappedLuminance(hsb(0, sat * 0.9, 0.34), 0.05),
    primary: cappedLuminance(hsb(0, sat, 0.72), 0.2),
    warm: warm ? cappedLuminance(warm, 0.12) : cappedLuminance(hsb(0.07, sat * 0.95, 0.58), 0.15),
    cool: cool ? cappedLuminance(cool, 0.2) : cappedLuminance(hsb(-0.09, sat * 0.95, 0.46), 0.1),
  };
}

/** The mesh as CSS: the same three soft blobs over the base as macOS's meshImage, placed as there (top-left origin). */
export function meshCSS(hex: string | null | undefined, hex2: string | null | undefined, light: boolean) {
  const p = meshPalette(hex, hex2, light);
  const blob = (c: RGB, x: number, y: number, r: number) =>
    // macOS draws round blobs of radius r × 240 into a 240 × 150 bitmap that is then stretched over the window, so each
    // blob is r of the width across and r × 1.6 of the height tall.
    `radial-gradient(${r * 100}vw ${r * 160}vh at ${x * 100}% ${y * 100}%, ${css(c)} 0%, ${css(c, 0.55)} 45%, ${css(c, 0)} 100%)`;
  // CG draws bottom-up: macOS's (x, y) are (x, 1 - y) here.
  return [blob(p.primary, 0.05, 0.08, 0.7), blob(p.warm, 0.62, -0.05, 0.62), blob(p.cool, 0.92, 0.9, 0.72), css(p.base)].join(", ");
}

/** The window's surface for a Space: what fills the frame, and whether the window shows the desktop through. With a
 *  `backdrop`, Glass's tint is calibrated for it to look as the Mac's glass (glassMaterial.ts); without (previews, other
 *  materials) it is the ink at the Mac's tint strength. */
export function surfaceFor(hex: string | null | undefined, hex2: string | null | undefined, bg: SpaceBackground, backdrop?: Backdrop) {
  const light = bg.tone === "light";
  const accent = accentRGB(hex);
  if (bg.style === "glass") {
    const ink = glassInk(accent, light);
    const tint = backdrop ? glassOverlay(ink, bg.seeThrough, light, backdrop, glassTint(bg.seeThrough)) : { color: ink, alpha: glassTint(bg.seeThrough), saturate: 1 };
    return { fill: css(tint.color, tint.alpha), translucent: true, grain: 0, dark: inkIsDark(accent, bg), saturate: tint.saturate };
  }
  return {
    fill: hex2 ? meshCSS(hex, hex2, light) : css(frameColor(accent, light)),
    translucent: false,
    grain: grainOpacity(bg),
    dark: inkIsDark(accent, bg),
    saturate: 1,
  };
}
