export type BranchColors = ReadonlyMap<string, string>;

interface ColorBranch {
  name: string;
  remote?: string;
  isRemote?: boolean;
  current?: boolean;
}

type RGB = readonly [number, number, number];
const NEUTRAL = "#8A857C";

function nameHash(name: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < name.length; i++) hash = Math.imul(hash ^ name.charCodeAt(i), 0x01000193);
  hash = Math.imul(hash ^ (hash >>> 16), 0x85ebca6b);
  return (hash ^ (hash >>> 13)) >>> 0;
}

// Hue and chroma come from OKLCH so every branch is equally vivid. Lightness
// is solved per hue for one relative luminance, which keeps the color at
// least 3:1 against both the light and the dark app surfaces.
const LUMINANCE = 0.205;
const CHROMA_MIN = 0.12;
const CHROMA_SPAN = 0.05;
const AMBER_END = 125, AMBER_SPAN = 90;

function oklchLinear(l: number, c: number, hue: number): RGB {
  const h = hue * Math.PI / 180;
  const a = c * Math.cos(h), b = c * Math.sin(h);
  const l1 = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m1 = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s1 = (l - 0.0894841775 * a - 1.2914855480 * b) ** 3;
  return [
    4.0767416621 * l1 - 3.3077115913 * m1 + 0.2309699292 * s1,
    -1.2684380046 * l1 + 2.6097574011 * m1 - 0.3413193965 * s1,
    -0.0041960863 * l1 - 0.7034186147 * m1 + 1.7076147010 * s1,
  ];
}

const inGamut = (rgb: RGB) => rgb.every(value => value >= -1e-4 && value <= 1 + 1e-4);
const encode = (value: number) => {
  const v = Math.min(1, Math.max(0, value));
  return v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055;
};

function generatedColor(name: string, rotation = 0): string {
  const hash = nameHash(name);
  // Skip the amber band (OKLCH 35°–125°, including murky olive): the UI uses amber for uncommitted,
  // behind and warning states, and a branch must never read as one.
  const hue = (AMBER_END + ((hash / 0x100000000 * 360 + rotation * 137.507764) % 360) * (360 - AMBER_SPAN) / 360) % 360;
  const chroma = CHROMA_MIN + ((hash >>> 8) & 255) / 255 * CHROMA_SPAN;
  const at = (lightness: number): RGB => {
    // Reduce chroma, never lightness, until the hue fits in sRGB.
    let c = chroma, rgb = oklchLinear(lightness, c, hue);
    while (!inGamut(rgb) && c > 0.02) rgb = oklchLinear(lightness, c -= 0.005, hue);
    return rgb;
  };
  let low = 0.3, high = 0.9;
  for (let step = 0; step < 16; step++) {
    const middle = (low + high) / 2;
    const [r, g, b] = at(middle).map(value => Math.min(1, Math.max(0, value)));
    if (r * 0.2126 + g * 0.7152 + b * 0.0722 < LUMINANCE) low = middle;
    else high = middle;
  }
  const rgb = at((low + high) / 2);
  // Hex keeps existing alpha-suffix callers (`${color}66`) working.
  return "#" + rgb.map(value => Math.round(encode(value) * 255).toString(16).padStart(2, "0")).join("");
}

function rgbOf(hex: string): RGB {
  return [Number.parseInt(hex.slice(1, 3), 16), Number.parseInt(hex.slice(3, 5), 16), Number.parseInt(hex.slice(5, 7), 16)];
}

// Perceptual (OKLab) distance: equal steps look equally different, unlike RGB.
function labOf([r, g, b]: RGB): RGB {
  const [lr, lg, lb] = [r, g, b].map(value => {
    const v = value / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  return [0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s];
}

// About 60° of hue at the generated chroma: neighbouring lanes never look alike.
const DISTINCT = 0.14;

function nextColor(name: string, assigned: readonly RGB[]): string {
  const labs = assigned.map(labOf);
  let best = generatedColor(name), bestDistance = -1;
  for (let rotation = 0; rotation < 32; rotation++) {
    const color = rotation === 0 ? best : generatedColor(name, rotation);
    const lab = labOf(rgbOf(color));
    const distance = labs.reduce((minimum, other) => Math.min(minimum, Math.hypot(...lab.map((value, i) => value - other[i]))), Infinity);
    if (distance > bestDistance) { best = color; bestDistance = distance; }
    if (distance >= DISTINCT) break;
  }
  return best;
}

/** A deterministic fallback also covers branch names absent from a snapshot. */
export function branchColor(name: string, colors?: BranchColors): string {
  return name ? colors?.get(name) ?? generatedColor(name) : NEUTRAL;
}

/** Build one immutable snapshot per repository. Retain existing assignments
 * across refreshes; visible locals get the first choices on an initial load. */
export function createBranchColors(
  branches: readonly ColorBranch[], previous?: BranchColors, preferredNames: readonly string[] = [],
): BranchColors {
  const aliases = new Map<string, string>();
  const locals = branches.filter(branch => !branch.isRemote)
    .sort((a, b) => Number(!!b.current) - Number(!!a.current));
  for (const branch of locals) {
    if (branch.remote && !aliases.has(branch.remote)) aliases.set(branch.remote, branch.name);
  }
  const preferred = new Set(preferredNames);
  const names = [...new Set(branches.map(branch => branch.isRemote
    ? aliases.get(branch.name) ?? branch.name : branch.name).filter(Boolean))]
    .sort((a, b) => Number(preferred.has(b)) - Number(preferred.has(a)) || (a < b ? -1 : a > b ? 1 : 0));
  const colors = new Map<string, string>();
  const used = new Set<string>();
  for (const name of names) {
    const color = previous?.get(name);
    if (color && !used.has(color)) { colors.set(name, color); used.add(color); }
  }
  const assigned = [...used].map(rgbOf);
  for (const name of names) {
    if (colors.has(name)) continue;
    const color = nextColor(name, assigned);
    colors.set(name, color);
    assigned.push(rgbOf(color));
  }
  for (const [alias, name] of aliases) {
    const color = colors.get(name);
    if (color) colors.set(alias, color);
  }
  return colors;
}
