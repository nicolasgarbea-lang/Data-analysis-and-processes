/* core.js: config, palette, math helpers, the particle buffer (B) and shape primitives.
   build.py concatenates core.js + scenes.js + engine.js inside one IIFE,
   so everything declared here is visible to the other two files. */

const THREE = window.THREE;
const params = new URLSearchParams(location.search);
const REDUCE = matchMedia("(prefers-reduced-motion: reduce)").matches;
const SMALL = Math.min(innerWidth, innerHeight) < 600 || innerWidth < 760;

/* ---------- tunables (see references/reference.md, "Parameter table") ---------- */
const N = SMALL ? 9000 : 18000;   // particle count. Same for every scene. 18k holds 60 fps on a laptop.
const HOLD = 0.7;                 // share of a chapter spent on its own scene; the remaining 0.3 morphs to the next
const ACT = 0.6;                  // in-scene action (dyn, beats) runs from u=0 to u=ACT, then the scene rests
const SCROLL_DAMP = 4.2;          // higher = scroll catches up faster. 3 = floaty, 6 = tight
const MORPH_SPREAD = 0.35;        // how far particles drift outward mid-morph
const MORPH_SWIRL = 1.1;          // radians of vortex rotation at the middle of a morph
const MORPH_STAGGER = 0.34;       // share of the morph spent staggering start times (width of the sweep)
const WOBBLE = 0.012;             // idle breathing of each particle
const FOV = 35;                   // narrow lens = cinematic, less distortion
const ADDITIVE = true;            // true on dark grounds: overlapping points glow. false on light grounds (they would wash out)

/* ---------- palette: 0..1 RGB. Keep in sync with the CSS variables in style.css (Blueprint theme) ---------- */
const C = {
  primary: [0.812, 0.89, 1.0],          // --primary         #cfe3ff  main structure colour
  primarySoft: [0.435, 0.576, 0.769],   // --primary-soft    #6f93c4  secondary structure, fills, dust
  primaryStrong: [1.0, 1.0, 1.0],       // --primary-strong  #ffffff  emphasis, cores, headers
  accent: [1.0, 0.702, 0.278],          // --accent          #ffb347  the ONE accent: the problem, the focus, the change
  text: [0.91, 0.94, 1.0],              // --text            #e8f0ff  rarely used in particles
  muted: [0.47, 0.569, 0.714],          // --muted           #7891b6  rings, axes, inactive items
};

/* ---------- deterministic randomness: same seed = same scene on every load (QA depends on it) ---------- */
let seed = 20260918;
const rnd = () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const gauss = () => { let u = 0, v = 0; while (!u) u = rnd(); while (!v) v = rnd(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
const rr = (a, b) => a + (b - a) * rnd();
const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));
const lerp = (a, b, t) => a + (b - a) * t;
const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);   // cubic in-out
const easeOut = (t) => 1 - Math.pow(1 - t, 3);
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); }; // 0 -> 1 between a and b
const TAU = Math.PI * 2;
const unit = () => { let x = gauss(), y = gauss(), z = gauss(); const l = Math.hypot(x, y, z) || 1; return [x / l, y / l, z / l]; };

// Local coordinate frame: rotate (Z, then X, then Y), then translate. Returns M(x, y, z) -> [x, y, z].
function frame(cx, cy, cz, rx = 0, ry = 0, rz = 0) {
  const sx = Math.sin(rx), cxr = Math.cos(rx), sy = Math.sin(ry), cyr = Math.cos(ry), sz = Math.sin(rz), czr = Math.cos(rz);
  return (x, y, z = 0) => {
    let x1 = x * czr - y * sz, y1 = x * sz + y * czr, z1 = z;
    let y2 = y1 * cxr - z1 * sx, z2 = y1 * sx + z1 * cxr; y1 = y2; z1 = z2;
    let x3 = x1 * cyr + z1 * sy, z3 = -x1 * sy + z1 * cyr;
    return [x3 + cx, y1 + cy, z3 + cz];
  };
}
// Cubic bezier point, written into o.
const bez = (p0, p1, p2, p3, t, o = [0, 0, 0]) => {
  const k = 1 - t, a = k * k * k, b = 3 * k * k * t, c = 3 * k * t * t, d = t * t * t;
  o[0] = a * p0[0] + b * p1[0] + c * p2[0] + d * p3[0];
  o[1] = a * p0[1] + b * p1[1] + c * p2[1] + d * p3[1];
  o[2] = a * p0[2] + b * p1[2] + c * p2[2] + d * p3[2];
  return o;
};

/* ---------- B: one scene's target layout for all N particles ----------
   p: positions (xyz), c: colours (rgb 0..1), a: alpha, s: size multiplier.
   tag, g: free Int16 slots so dyn() knows which particle belongs to what (-1 = untagged).
   x1, x2, x3: free Float32 slots for per-particle parameters (phase, lane, progress...).
   anch: named 3D points for callouts. */
class B {
  constructor() {
    this.p = new Float32Array(N * 3); this.c = new Float32Array(N * 3); this.a = new Float32Array(N); this.s = new Float32Array(N);
    this.tag = new Int16Array(N).fill(-1); this.g = new Int16Array(N).fill(-1);
    this.x1 = new Float32Array(N); this.x2 = new Float32Array(N); this.x3 = new Float32Array(N);
    this.n = 0; this.anch = {};
  }
  get full() { return this.n >= N; }
  put(v, col, a = 1, s = 1) {
    if (this.n >= N) return -1;
    const i = this.n++;
    this.p[i * 3] = v[0]; this.p[i * 3 + 1] = v[1]; this.p[i * 3 + 2] = v[2];
    this.c[i * 3] = col[0]; this.c[i * 3 + 1] = col[1]; this.c[i * 3 + 2] = col[2];
    this.a[i] = a; this.s[i] = s; return i;
  }
  // number of particles for a fraction f of the total, capped by what is left
  budget(f) { return Math.max(0, Math.min(N - this.n, Math.round(N * f))); }
  // fill every remaining slot with faint background dust. ALWAYS call before order().
  dust(rMin = 16, rMax = 30, alpha = 0.22) {
    while (this.n < N) { const d = unit(), r = rr(rMin, rMax); this.put([d[0] * r, d[1] * r * 0.7, d[2] * r], rnd() < 0.15 ? C.accent : C.primarySoft, alpha * rnd(), 0.7); }
  }
  // Sort particles by angle around the vertical axis. Every scene is sorted the same way, so
  // particle i sits at a similar angle in every scene and morphs sweep around the axis instead of
  // criss-crossing the screen. ALWAYS end build() with `b.dust(); return b.order();`
  order() {
    const idx = new Uint32Array(N); const key = new Float32Array(N);
    for (let i = 0; i < N; i++) { idx[i] = i; key[i] = Math.atan2(this.p[i * 3], this.p[i * 3 + 2]) + this.p[i * 3 + 1] * 0.02; }
    idx.sort((x, y) => key[x] - key[y]);
    const perm = (arr, k) => { const o = new arr.constructor(arr.length); for (let i = 0; i < N; i++) for (let j = 0; j < k; j++) o[i * k + j] = arr[idx[i] * k + j]; return o; };
    this.p = perm(this.p, 3); this.c = perm(this.c, 3); this.a = perm(this.a, 1); this.s = perm(this.s, 1);
    this.tag = perm(this.tag, 1); this.g = perm(this.g, 1); this.x1 = perm(this.x1, 1); this.x2 = perm(this.x2, 1); this.x3 = perm(this.x3, 1);
    return this;
  }
}

/* ---------- shape primitives. Each writes `count` particles into b and returns their ids. ---------- */

// A card or page in local frame M: outline plus rows of "text lines". Use for documents, cards, screens, messages, records.
// o.red = row indices drawn in the accent (highlight a line).
function sheet(b, M, w, h, count, o = {}) {
  const rows = []; const step = Math.max(0.045, h / 20); let y = h / 2 - h * 0.12, first = true, ri = 0;
  while (y > -h / 2 + h * 0.08) {
    if (!first && rnd() < 0.13) { y -= step; continue; }
    rows.push([y, first ? rr(0.35, 0.55) : rnd() < 0.2 ? rr(0.2, 0.6) : rr(0.72, 0.98), ri++]); first = false; y -= step;
  }
  let tot = 0; const cum = rows.map((r) => (tot += r[1]));
  const nOut = Math.round(count * (o.outline ?? 0.2));
  const col = o.col || C.primary, edge = o.edge || C.primarySoft, alpha = o.alpha ?? 1;
  const ids = [];
  for (let k = 0; k < nOut; k++) {
    let t = rnd() * 2 * (w + h), x, yy;
    if (t < w) { x = -w / 2 + t; yy = h / 2; } else if ((t -= w) < h) { x = w / 2; yy = h / 2 - t; } else if ((t -= h) < w) { x = w / 2 - t; yy = -h / 2; } else { t -= w; x = -w / 2; yy = -h / 2 + t; }
    ids.push(b.put(M(x, yy, 0), edge, alpha * 0.85, 0.85));
  }
  for (let k = nOut; k < count; k++) {
    const r = rnd() * tot; let j = 0; while (cum[j] < r) j++;
    const row = rows[j]; const x = -w / 2 + w * 0.1 + rnd() * row[1] * w * 0.8;
    const red = o.red && o.red.includes(row[2]);
    ids.push(b.put(M(x, row[0] + gauss() * 0.006, 0), red ? C.accent : row[2] === 0 ? C.primaryStrong : col, alpha, red ? 1.15 : 1));
  }
  return ids;
}
// Sphere surface (or solid ball with o.solid). o.colFn(dir) colours by direction, e.g. a red cap.
function shell(b, c, r, count, col, o = {}) {
  const ids = [];
  for (let k = 0; k < count; k++) {
    const d = unit(); const rad = r * (o.solid ? Math.cbrt(rnd()) : 1 + gauss() * (o.jit ?? 0.03));
    const cc = o.colFn ? o.colFn(d) : col;
    ids.push(b.put([c[0] + d[0] * rad, c[1] + d[1] * rad, c[2] + d[2] * rad], cc, o.a ?? 1, o.s ?? 1));
  }
  return ids;
}
// Horizontal ring (XZ plane), or vertical (XY) with o.vertical. o.dashed = 90 dashes. o.h = vertical thickness.
function ring(b, c, r, count, col, o = {}) {
  const ids = [];
  for (let k = 0; k < count; k++) {
    const t = o.dashed ? Math.floor(rnd() * 90) / 90 * TAU + rnd() * 0.035 : rnd() * TAU;
    const rad = r + gauss() * (o.w ?? 0.01);
    const v = o.vertical ? [c[0] + Math.cos(t) * rad, c[1] + Math.sin(t) * rad, c[2]] : [c[0] + Math.cos(t) * rad, c[1] + (o.h ? gauss() * o.h : 0), c[2] + Math.sin(t) * rad];
    ids.push(b.put(v, col, o.a ?? 0.7, o.s ?? 0.8));
  }
  return ids;
}
// Straight dotted line from p to q. Stores t (0..1 along the line) in x1.
function line(b, p, q, count, col, a = 0.7, s = 0.8, jit = 0.01) {
  const ids = [];
  for (let k = 0; k < count; k++) { const t = rnd(); const i = b.put([lerp(p[0], q[0], t) + gauss() * jit, lerp(p[1], q[1], t) + gauss() * jit, lerp(p[2], q[2], t) + gauss() * jit], col, a, s); if (i >= 0) b.x1[i] = t; ids.push(i); }
  return ids;
}
// Curved dotted path along a cubic bezier. Stores t in x1 (use it for packets travelling the path in dyn()).
function curve(b, p0, p1, p2, p3, count, col, a = 0.7, s = 0.8, jit = 0.01) {
  const ids = []; const o = [0, 0, 0];
  for (let k = 0; k < count; k++) {
    const t = rnd(); bez(p0, p1, p2, p3, t, o);
    const i = b.put([o[0] + gauss() * jit, o[1] + gauss() * jit, o[2] + gauss() * jit], col, a, s); if (i >= 0) b.x1[i] = t; ids.push(i);
  }
  return ids;
}
// Box outline (12 edges), centre c, size [w, h, d].
function box(b, c, size, count, col, a = 0.8, s = 0.85) {
  const [w, h, d] = size.map((v) => v / 2); const ids = []; const E = [];
  for (const sy of [-1, 1]) for (const sz of [-1, 1]) E.push([[-w, sy * h, sz * d], [w, sy * h, sz * d]]);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) E.push([[sx * w, -h, sz * d], [sx * w, h, sz * d]]);
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) E.push([[sx * w, sy * h, -d], [sx * w, sy * h, d]]);
  for (let k = 0; k < count; k++) {
    const e = E[(rnd() * 12) | 0]; const t = rnd();
    ids.push(b.put([c[0] + lerp(e[0][0], e[1][0], t), c[1] + lerp(e[0][1], e[1][1], t), c[2] + lerp(e[0][2], e[1][2], t)], col, a, s));
  }
  return ids;
}
// Filled disc in the XZ plane.
function disc(b, c, r, count, col, a = 0.8, s = 0.9) {
  const ids = [];
  for (let k = 0; k < count; k++) { const t = rnd() * TAU, rad = r * Math.sqrt(rnd()); ids.push(b.put([c[0] + Math.cos(t) * rad, c[1], c[2] + Math.sin(t) * rad], col, a, s)); }
  return ids;
}
// Rays bursting out of a sphere (radius r0, ray length len). Density falls off with distance.
function rays(b, c, r0, len, count, nDirs = 260) {
  const dirs = Array.from({ length: nDirs }, unit); const ids = [];
  for (let k = 0; k < count; k++) {
    const d = dirs[(rnd() * dirs.length) | 0]; const t = Math.pow(rnd(), 2.4) * len; const r = r0 + t; const j = 0.012 * r;
    ids.push(b.put([c[0] + d[0] * r + gauss() * j, c[1] + d[1] * r + gauss() * j, c[2] + d[2] * r + gauss() * j], rnd() < 0.12 ? C.accent : rnd() < 0.5 ? C.primary : C.primarySoft, clamp(1 - t / len) * 0.9 + 0.05, 0.85));
  }
  return ids;
}
// Double helix around the vertical axis.
function helix(b, c, r, h, turns, count, col, a = 0.85, s = 0.9) {
  const ids = [];
  for (let k = 0; k < count; k++) { const t = rnd(); const ang = t * turns * TAU + (rnd() < 0.5 ? 0 : Math.PI); ids.push(b.put([c[0] + Math.cos(ang) * r, c[1] - h / 2 + t * h, c[2] + Math.sin(ang) * r], col, a, s)); }
  return ids;
}
/* ---------- show anything: text, SVG icons and logos, images ----------
   All three rasterise onto a hidden canvas, then sample `count` particles from the filled pixels.
   Common options: { width: 8 (world units), at: [x,y,z], rot: [rx,ry,rz], col: C.primary | "image",
                     depth: 0.04 (z jitter), a: 1, s: 0.9, threshold: 0.5, accentFn: (u, v) => bool }
   accentFn gets the normalised pixel position (u, v in 0..1) and returns true to paint it in the accent. */
const PRELOAD = [];
// Declare images at the TOP LEVEL of scenes.js: const LOGO = image("asset:<your-file>.png") with the real file name;
// build.py turns "asset:<file>" into an inline data URL from template/assets/. The engine waits for every image before building scenes.
function image(src) {
  const h = { src, img: new Image() };
  h.ready = new Promise((res, rej) => { h.img.onload = () => res(); h.img.onerror = () => rej(new Error("image failed to load: " + src.slice(0, 50))); });
  h.img.src = src; PRELOAD.push(h.ready); return h;
}
function _place(o) { const at = o.at || [0, 0, 0], r = o.rot || [0, 0, 0]; return frame(at[0], at[1], at[2], r[0], r[1], r[2]); }
function _sample(b, cv, count, o, mode) {
  const W = cv.width, H = cv.height; const data = cv.getContext("2d", { willReadFrequently: true }).getImageData(0, 0, W, H).data;
  const th = o.threshold ?? 0.5; const pts = [];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const k = (y * W + x) * 4; const a = data[k + 3] / 255; const lum = (0.2126 * data[k] + 0.7152 * data[k + 1] + 0.0722 * data[k + 2]) / 255;
    const v = mode === "alpha" ? a : mode === "dark" ? a * (1 - lum) : a * lum;   // "dark": dark pixels on light image; "light": the reverse
    if (v > th) pts.push(x, y, k);
  }
  if (!pts.length) { console.warn("show-anything: no pixels above threshold; lower o.threshold or change o.mode"); return []; }
  const w = o.width ?? 8, h = (w * H) / W, M = _place(o), n = pts.length / 3, ids = [];
  for (let c = 0; c < count; c++) {
    const j = ((rnd() * n) | 0) * 3; const u = (pts[j] + rnd()) / W, v = (pts[j + 1] + rnd()) / H; const k = pts[j + 2];
    let col = o.col === "image" ? [data[k] / 255, data[k + 1] / 255, data[k + 2] / 255] : o.col || C.primary;
    if (o.accentFn && o.accentFn(u, v)) col = C.accent;
    ids.push(b.put(M(u * w - w / 2, h / 2 - v * h, gauss() * (o.depth ?? 0.04)), col, o.a ?? 1, o.s ?? 0.9));
  }
  return ids;
}
// Particles form text. "\n" for line breaks. o.weight (default 500), o.font (default the site sans), o.width.
function fromText(b, text, count, o = {}) {
  const lines = String(text).split("\n"); const px = 180; const font = `${o.weight ?? 500} ${px}px ${o.font || "Geist, sans-serif"}`;
  const cv = document.createElement("canvas"); let ctx = cv.getContext("2d"); ctx.font = font;
  const tw = Math.max(...lines.map((l) => ctx.measureText(l).width)); const lh = px * 1.05;
  cv.width = Math.ceil(tw + px * 0.2); cv.height = Math.ceil(lh * lines.length + px * 0.2);
  ctx = cv.getContext("2d", { willReadFrequently: true }); ctx.font = font; ctx.fillStyle = "#000"; ctx.textBaseline = "middle"; ctx.textAlign = "center";
  lines.forEach((l, i) => ctx.fillText(l, cv.width / 2, px * 0.1 + lh * (i + 0.5)));
  return _sample(b, cv, count, o, "alpha");
}
// Particles form an SVG path: any icon (Lucide, Heroicons, Simple Icons) or a logo exported as a path.
// d = the path's "d" attribute (or an array of them), viewBox = [w, h] of the source SVG (24x24 for most icon sets).
// o.stroke = line width in viewBox units for outline icons (Lucide etc. are stroke icons: use stroke: 2). Default: filled.
function fromPath(b, d, viewBox, count, o = {}) {
  const S = 512 / Math.max(viewBox[0], viewBox[1]); const cv = document.createElement("canvas");
  cv.width = Math.ceil(viewBox[0] * S) + 16; cv.height = Math.ceil(viewBox[1] * S) + 16;
  const ctx = cv.getContext("2d", { willReadFrequently: true }); ctx.translate(8, 8); ctx.scale(S, S);
  for (const p of [].concat(d)) {
    const path = new Path2D(p);
    if (o.stroke) { ctx.lineWidth = o.stroke; ctx.lineCap = "round"; ctx.lineJoin = "round"; ctx.strokeStyle = "#000"; ctx.stroke(path); }
    else { ctx.fillStyle = "#000"; ctx.fill(path, o.evenodd ? "evenodd" : "nonzero"); }
  }
  return _sample(b, cv, count, o, "alpha");
}
// Particles form a raster image (PNG/JPG/WebP from template/assets/). o.mode: "alpha" (transparent PNG logo, default),
// "dark" (dark shapes on a light photo or scan), "light" (light shapes on dark). o.col: "image" keeps the image's colours.
function fromImage(b, handle, count, o = {}) {
  const img = handle.img; const sc = 320 / Math.max(img.naturalWidth, img.naturalHeight);
  const cv = document.createElement("canvas"); cv.width = Math.max(1, Math.round(img.naturalWidth * sc)); cv.height = Math.max(1, Math.round(img.naturalHeight * sc));
  cv.getContext("2d", { willReadFrequently: true }).drawImage(img, 0, 0, cv.width, cv.height);
  return _sample(b, cv, count, o, o.mode || "alpha");
}
// Lay out n items on a grid, centred, in the XY plane (z = 0). Returns [x, y, z] per item.
const grid = (n, cols, dx, dy) => Array.from({ length: n }, (_, k) => { const r = Math.floor(k / cols), c = k % cols, rows = Math.ceil(n / cols); return [(c - (cols - 1) / 2) * dx, ((rows - 1) / 2 - r) * dy, 0]; });

// Tag ids returned by any primitive so dyn() can find them.
const tagAll = (b, ids, tag, g = -1) => { for (const i of ids) if (i >= 0) { b.tag[i] = tag; if (g >= 0) b.g[i] = g; } return ids; };

/* ---------- per-particle constants used by morphs and dyn() ---------- */
const DLY = new Float32Array(N), SW = new Float32Array(N * 3), PH = new Float32Array(N);
for (let i = 0; i < N; i++) { DLY[i] = (i / N) * MORPH_STAGGER + rnd() * 0.08; const d = unit(); SW[i * 3] = d[0]; SW[i * 3 + 1] = d[1]; SW[i * 3 + 2] = d[2]; PH[i] = rnd(); }

/* ---------- scene registry. Every field is documented in references/reference.md, "Scene contract". ---------- */
const scenes = [];
const def = (s) => scenes.push(Object.assign({ len: 200, spin: 0, tilt: 0, ring: 0, callouts: [], beats: null, beatCams: null, kind: "hold", hud: () => ["", ""] }, s));
