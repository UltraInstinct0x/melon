/**
 * Glass calibration, all in one place: what macOS's Liquid Glass shows for a Space, and how each platform's own backdrop
 * responds, so the tint laid on it here comes out as the Mac's window does.
 *
 * Both are measured, not designed: window pictures over solid backdrops (dark, mid, light, saturated), in sRGB. The Mac
 * model fits its pictures to about 1 ΔE (CIEDE2000); a platform whose backdrop is a plain blur can only follow it with one
 * color at one opacity, which is exact for a mid-grey desktop and approximate away from it.
 */
type RGB = [number, number, number];

/** What is behind the shell's tint in a Glass window. */
export type Backdrop =
  /** Windows' acrylic (the default material): a luminosity-compressed blur of what is behind the window. */
  | "acrylic"
  /** The shell's own blurred wallpaper (Linux without a compositor blur, MELON_BACKDROP=wallpaper): its filter is ours. */
  | "wallpaper"
  /** The compositor's blur (KWin), which leaves colors as they are. */
  | "blur"
  /** Nothing blurs what is behind (GNOME, blur off): an opaque-enough tint in the color the Mac shows over mid grey. */
  | "none";

/** Each backdrop's response to a desktop color `b` (0…255): `gain × b + lift`, per channel. */
const RESPONSE: Record<Backdrop, { gain: RGB; lift: RGB; saturates?: boolean }> = {
  acrylic: { gain: [0.851, 0.832, 0.86], lift: [4.65, 7.49, 4.32] },
  wallpaper: { gain: [1, 1, 1], lift: [0, 0, 0], saturates: true },
  blur: { gain: [1, 1, 1], lift: [0, 0, 0] },
  none: { gain: [1, 1, 1], lift: [0, 0, 0] },
};

/**
 * Liquid Glass tinted with a Space's glass ink, one row of coefficients at See-through 0, 50 and 100 %. For a desktop
 * color B and the ink I (0…255), with L() the luma:
 *   out = c0·B + c1·L(B) + c2·L(B)²/255 + c3·I + c4·L(I) + c5·I·L(B)/255 + c6   (per channel)
 * Dark glass is close to the ink at the tint's strength over a processed desktop (contrast flattened, color kept); light
 * glass lifts the desktop strongly and deepens the ink's hue.
 */
type Row = [number, number, number, number, number, number, number];
const MAC_GLASS: Record<"dark" | "light", [Row, Row, Row]> = {
  dark: [
    [0.1738, 0.0443, -0.1432, 0.8242, -0.0008, 0.0253, 3.8763],
    [0.5018, 0.0367, -0.3483, 0.4903, 0.0029, 0.018, 13.22],
    [0.8179, 0.0393, -0.5478, 0.1563, 0.0077, 0.0085, 22.6178],
  ],
  light: [
    [0.1371, 2.2298, -0.0422, 3.0123, -0.0899, -2.2756, -506.5579],
    [0.3897, 1.2017, -0.03, 1.7706, -0.0242, -1.343, -246.7662],
    [0.6377, 0.2327, -0.0518, 0.553, 0.0539, -0.4316, 2.8633],
  ],
};

const luma = (c: Readonly<RGB>) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
const channels = (f: (n: 0 | 1 | 2) => number): RGB => [f(0), f(1), f(2)];
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

function coefficients(seeThrough: number, light: boolean): Row {
  const [none, half, full] = MAC_GLASS[light ? "light" : "dark"];
  const at = clamp(seeThrough, 0, 1) * 2;
  const [from, to] = at < 1 ? [none, half] : [half, full];
  const f = at < 1 ? at : at - 1;
  return from.map((v, k) => v + (to[k as 0] - v) * f) as Row;
}

/** The color Liquid Glass shows over a desktop color (both 0…255). */
function macGlass(c: Row, ink: RGB, backdrop: RGB): RGB {
  const l = luma(backdrop);
  return channels((n) => c[0] * backdrop[n] + c[1] * l + (c[2] * l * l) / 255 + c[3] * ink[n] + c[4] * luma(ink) + (c[5] * ink[n] * l) / 255 + c[6]);
}

/**
 * The tint to lay on `backdrop` for a Space's glass ink (0…1) so the window matches the Mac's: the opacity follows how
 * much the Mac's glass lets a dark and a light desktop differ, the color puts a mid-grey desktop exactly where the Mac does.
 * `saturate` is for the wallpaper the shell blurs itself (Liquid Glass keeps more of the desktop's color than it lets through).
 * With nothing blurring, `floor` is the opacity text needs over a sharp desktop, and only the color follows the Mac.
 */
export function glassOverlay(ink: RGB, seeThrough: number, light: boolean, backdrop: Backdrop, floor = 0.98): { color: RGB; alpha: number; saturate: number } {
  const c = coefficients(seeThrough, light);
  const i = channels((n) => ink[n] * 255);
  const { gain, lift, saturates } = RESPONSE[backdrop];
  const dark = macGlass(c, i, [32, 32, 32]);
  const bright = macGlass(c, i, [232, 232, 232]);
  const slope = channels((n) => (bright[n] - dark[n]) / 200 / gain[n]).reduce((a, b) => a + b) / 3;
  const mid = macGlass(c, i, [128, 128, 128]);
  const target = channels((n) => clamp(mid[n], 0, 255));
  const under = channels((n) => gain[n] * 128 + lift[n]);
  // No weaker than what reaching the mid-grey color takes.
  const needed = channels((n) => (target[n] > under[n] ? (target[n] - under[n]) / (255 - under[n]) : (under[n] - target[n]) / under[n]));
  const alpha = backdrop === "none" ? floor : clamp(Math.max(1 - slope, ...needed), 0.02, 0.98);
  const color = channels((n) => clamp((target[n] - (1 - alpha) * under[n]) / alpha, 0, 255) / 255);
  const saturate = saturates ? clamp(c[0] / (1 - alpha), 1, 3) : 1;
  return { color, alpha, saturate };
}
