/* scenes.js: Limmat AG, day-ahead planning. One def({...}) per chapter, in scroll order.
   Each scene id matches a <section data-ch="id"> in index.html.

     id          pattern                         message
     hero        sphere + rays                   Limmat AG buys tomorrow's power today
     price       timeline + data (act)           Swiss price 2019 to 2026, peak 488 in Aug 2022
     swing       word                            the daily price swing is 5.5x wider than in 2019
     grid        flow on a map (act)             producers -> Swissgrid -> Limmat AG -> homes
     gate        clock (act)                     all 24 bids close at 11:00
     pipeline    pipeline of stages (act)        data -> two models -> battery optimiser -> bid list
     drivers     data (act)                      what the demand model uses
     demandday   forecast vs reality (act)       October error 3.34 MW (1.1 %)
     pricechange transform (act)                 predicting the change: error 41.0 -> 12.6
     battery     day plan + battery (act)        charge at 45, discharge at 239
     savings     data (act)                      CHF 4.2 M saved in 13 months
     end         core + rings                    takeaway, then the demo

   All numbers come from the project repo (data/processed, reports/) and the slides.
*/

/* ---------- DATA (real) ---------- */
// Swiss day-ahead price, monthly mean, EUR/MWh, Jan 2019 .. Oct 2026 (data/processed/price_ch_hourly.parquet)
const MONTHLY = [62,49,36,39,38,32,38,34,37,40,46,41,43,34,26,17,17,26,33,36,46,38,41,51,60,54,56,64,58,74,81,83,138,198,227,282,219,209,306,227,197,255,383,488,405,184,219,280,157,154,125,116,86,92,82,94,97,105,103,81,84,70,73,62,62,48,39,59,81,83,125,126,136,148,117,85,70,63,91,79,96,106,117,114,133,114,133,85,99,102,117,140,168,222];
const PEAK = 43;   // Aug 2022, 488
// Sun 11 Oct 2026, hourly price EUR/MWh, and the ml_battery plan: state of charge at the end of each hour, MWh
const DAY_PRICE = [199,188,186,186,186,184,190,209,194,192,170,149,125,45,50,135,179,214,231,239,235,229,224,218];
const DAY_SOC = [20,20,20,21.7,21.7,21.7,21.7,21.7,4,4,4,4,4,23,36,36,36,36,36,20,20,20,20,20];
// Mon 12 Oct 2026, ewz demand MW: bid (forecast at 10:00 day D) and actual (day D+1)
const DEM_BID = [216.5,206.0,197.8,193.9,202.0,221.2,263.5,306.8,334.8,343.9,347.9,350.8,344.3,341.7,336.0,335.8,333.8,338.7,343.6,340.6,319.4,295.8,270.3,239.3];
const DEM_ACT = [215.0,203.7,199.0,195.4,199.4,221.9,265.0,308.0,332.4,337.6,339.5,336.4,332.5,327.6,318.9,315.5,316.4,323.2,335.4,336.9,313.0,287.8,263.0,238.4];
// demand model: MAE increase in MW when a group of inputs is removed (reports/importance_groups_demand.csv)
const DRIVERS = [["Past demand", 47.2], ["Weekday", 12.3], ["Holidays", 9.5], ["Weather", 7.0]];
// real-settlement savings per month, kCHF: [forecast part, battery part], Oct 2025 .. Oct 2026 (reports/backtest_imbalance_real_monthly.md)
const SAVE = [[218.5,30.0],[506.8,23.7],[434.3,9.8],[600.4,14.7],[108.1,13.4],[73.6,50.1],[1195.4,103.0],[18.8,110.1],[5.2,76.6],[35.3,88.6],[50.1,87.3],[102.2,86.8],[125.8,45.5]];
const SAVE_MON = ["Oct 2025","Nov 2025","Dec 2025","Jan 2026","Feb 2026","Mar 2026","Apr 2026","May 2026","Jun 2026","Jul 2026","Aug 2026","Sep 2026","Oct 2026"];
const MON = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
const MAP_FILL = image("asset:ch-fill.png"), MAP_EDGE = image("asset:ch-edge.png");   // Swiss silhouette traced from the Market slide
const hh = (h) => String(Math.floor(h)).padStart(2, "0") + ":00";

/* 0. HERO: one dense body with rays, a lit amber cap. Rays push out as you start scrolling. */
def({
  id: "hero", title: "Limmat AG", len: 150, spin: 0.05, ring: 4.4,
  cam: { pos: [0, -2.5, 22], look: [0, -2.7, 0] },
  hud: () => ["24 h", "of power bought one day ahead"],
  build() {
    const b = new B(); const key = [0.75, 0.35, 0.55];
    const nCore = b.budget(0.5);
    for (let k = 0; k < nCore; k++) {
      const d = unit(); const inner = rnd() < 0.22; const r = inner ? 2.55 * Math.cbrt(rnd()) : 2.6 + Math.abs(gauss()) * 0.09;
      const dot = d[0] * key[0] + d[1] * key[1] + d[2] * key[2];
      const col = !inner && dot > 0.45 + rnd() * 0.3 ? C.accent : inner ? C.primarySoft : C.primary;
      const i = b.put([d[0] * r, d[1] * r, d[2] * r], col, inner ? 0.35 : 0.8, inner ? 0.8 : 1); b.tag[i] = 0;
    }
    tagAll(b, rays(b, [0, 0, 0], 2.75, 7.5, b.budget(0.34)), 1);
    b.dust(); return b.order();
  },
  dyn(S, t, u, w) {
    const b = S.b; const sc = 1 + 0.35 * u;
    for (let i = 0; i < N; i++) {
      if (b.tag[i] < 0) continue;
      const k = b.tag[i] === 1 ? 1 + 0.05 * Math.sin(t * 1.1 + PH[i] * TAU) : 1 + 0.008 * Math.sin(t * 1.6 + PH[i] * 3);
      const f = k * (b.tag[i] === 1 ? sc : 1);
      w.p[i * 3] = b.p[i * 3] * f; w.p[i * 3 + 1] = b.p[i * 3 + 1] * f; w.p[i * 3 + 2] = b.p[i * 3 + 2] * f;
    }
  },
});

/* 1. PRICE (act): 94 monthly columns. A cursor sweeps 2019 -> 2026 and the columns rise behind it; Aug 2022 in the accent. */
const PX0 = -6.2, PX1 = 6.2, PBASE = -2.5, PSC = 5.3 / 488;
const pX = (k) => lerp(PX0, PX1, k / (MONTHLY.length - 1));
const pCur = (u) => lerp(PX0 - 0.3, PX1 + 0.3, clamp(u / 0.9));
const pMonth = (u) => clamp(Math.round(((pCur(u) - PX0) / (PX1 - PX0)) * (MONTHLY.length - 1)), 0, MONTHLY.length - 1);
def({
  id: "price", title: "Price since 2019", len: 240, kind: "act",
  cam: { pos: [3.0, 1.4, 26], look: [-5.2, 0.5, 0] },
  hud: (u) => { const k = pMonth(u); return [`${MONTHLY[k]} €/MWh`, `${MON[k % 12]} ${2019 + Math.floor(k / 12)}, monthly mean`]; },
  callouts: [
    { at: "y0", t: "2019", cls: "plain" },
    { at: "y1", t: "Oct 2026", s: "222 €/MWh", cls: "plain" },
    { at: "peak", t: "488 €/MWh", s: "Aug 2022", from: 0.44 },
  ],
  build() {
    const b = new B(); const nA = b.budget(0.44), nL = b.budget(0.2);
    const wsum = MONTHLY.reduce((s, v) => s + 0.35 + v * PSC, 0);
    MONTHLY.forEach((v, k) => {
      const h = v * PSC, x = pX(k), n = Math.round((nA * (0.35 + h)) / wsum); const pk = k === PEAK;
      for (let j = 0; j < n; j++) {
        const f = rnd(); const i = b.put([x + rr(-0.045, 0.045), PBASE + f * h, rr(-0.3, 0.3)], pk ? C.accent : C.primarySoft, pk ? 0.55 : 0.1 + 0.22 * f, 0.8);
        if (i >= 0) { b.tag[i] = 0; b.x1[i] = f * h; }
      }
    });
    for (let j = 0; j < nL; j++) {   // bright line along the tops
      const q = rnd() * (MONTHLY.length - 1); const k = Math.floor(q), fr = q - k; const v = lerp(MONTHLY[k], MONTHLY[Math.min(k + 1, MONTHLY.length - 1)], fr);
      const i = b.put([lerp(PX0, PX1, q / (MONTHLY.length - 1)) + gauss() * 0.01, PBASE + v * PSC + gauss() * 0.02, gauss() * 0.03], Math.abs(q - PEAK) < 0.6 ? C.accent : C.primary, 0.85, 0.95);
      if (i >= 0) { b.tag[i] = 0; b.x1[i] = v * PSC; }
    }
    line(b, [PX0 - 0.4, PBASE, 0], [PX1 + 0.4, PBASE, 0], b.budget(0.03), C.muted, 0.6, 0.8);
    for (let y = 0; y < 8; y++) line(b, [pX(y * 12), PBASE - 0.22, 0], [pX(y * 12), PBASE, 0], b.budget(0.002), C.muted, 0.7, 0.8, 0.005);
    tagAll(b, line(b, [0, PBASE - 0.4, 0.35], [0, PBASE + 5.9, 0.35], b.budget(0.025), C.primaryStrong, 0.5, 0.85, 0.01), 1);
    b.anch.y0 = [pX(0), PBASE - 0.65, 0]; b.anch.y1 = [pX(MONTHLY.length - 1), PBASE - 0.75, 0]; b.anch.peak = [pX(PEAK), PBASE + 488 * PSC + 0.1, 0];
    b.dust(); return b.order();
  },
  dyn(S, t, u, w) {
    const b = S.b; const cx = pCur(u);
    for (let i = 0; i < N; i++) {
      const tg = b.tag[i]; if (tg < 0) continue;
      if (tg === 1) { w.p[i * 3] = cx; w.a[i] = 0.5 * (1 - smooth(0.9, 1, u / 0.9)); continue; }
      const g = easeOut(clamp((cx - b.p[i * 3]) / 0.9));
      w.p[i * 3 + 1] = PBASE + b.x1[i] * g; w.a[i] = b.a[i] * (0.12 + 0.88 * g);
    }
  },
});

/* 2. SWING (word): "x5.5" in particles, with the 11 Oct 2026 price curve under it. */
const swX = (h) => lerp(-4.3, 4.3, h / 23), swY = (p) => -2.9 + ((p - 45) / (239 - 45)) * 1.7;
def({
  id: "swing", title: "Daily swing", len: 190,
  cam: { pos: [0, 0.2, 19], look: [-4.2, -0.3, 0] },
  hud: () => ["×5.5", "daily price swing, 2026 vs 2019"],
  callouts: [
    { at: "lo", t: "45 €/MWh", s: "13:00, 11 Oct 2026" },
    { at: "hi", t: "239 €/MWh", s: "19:00", cls: "primary left" },
  ],
  build() {
    const b = new B();
    tagAll(b, fromText(b, "×5.5", b.budget(0.56), { width: 8.6, at: [0, 1.3, 0], weight: 600, a: 0.62, accentFn: (u) => u < 0.24 }), 0);
    const n = b.budget(0.12);
    for (let j = 0; j < n; j++) { const q = rnd() * 23; const k = Math.floor(q), fr = q - k; const p = lerp(DAY_PRICE[k], DAY_PRICE[Math.min(23, k + 1)], fr); b.put([swX(q), swY(p) + gauss() * 0.015, gauss() * 0.03], C.primary, 0.8, 0.9); }
    line(b, [swX(0) - 0.2, -3.15, 0], [swX(23) + 0.2, -3.15, 0], b.budget(0.015), C.muted, 0.5, 0.8);
    shell(b, [swX(13), swY(45), 0], 0.16, b.budget(0.012), C.accent, { jit: 0.1 });
    shell(b, [swX(19), swY(239), 0], 0.16, b.budget(0.012), C.primaryStrong, { jit: 0.1 });
    b.anch.lo = [swX(13), swY(45), 0]; b.anch.hi = [swX(19), swY(239), 0];
    b.dust(); return b.order();
  },
  dyn(S, t, u, w) {
    const b = S.b;
    for (let i = 0; i < N; i++) { if (b.tag[i] !== 0) continue; w.p[i * 3 + 2] = b.p[i * 3 + 2] + Math.sin(t * 0.9 + b.p[i * 3] * 0.6) * 0.12; }
  },
});

/* 3. GRID (act): the Swiss map from the Market slide, lying back like a table. Scroll lights up the
   flow: producers -> Swissgrid (national grid) -> Limmat AG (DSO Zurich) -> homes (local grid, accent). */
const MAPW = 9.4, MAPH = MAPW * 0.6429, MAPAT = [0, -0.6, 0], MAPROT = [-1.0, 0, 0];
const MAPM = frame(MAPAT[0], MAPAT[1], MAPAT[2], MAPROT[0], MAPROT[1], MAPROT[2]);
const mp = (uv, lift = 0.06) => MAPM(uv[0] * MAPW - MAPW / 2, MAPH / 2 - uv[1] * MAPH, lift);
const NODE = { border: [0.4922, 0.1023], tso: [0.4638, 0.2093], dso: [0.5725, 0.2174], home1: [0.6242, 0.3502], home2: [0.6801, 0.31], sun: [0.3204, 0.3438],
  h1: [0.3204, 0.8696], h2: [0.5259, 0.624], h3: [0.6517, 0.7609], b1: [0.3318, 0.4308], b2: [0.2867, 0.6804], b3: [0.5854, 0.5032] };
// [node list, stage (0 producers -> grid, 1 Swissgrid -> Limmat AG, 2 Limmat AG -> homes), local grid?]
const GPATHS = [[["h1", "b2", "b1", "tso"], 0], [["h2", "tso"], 0], [["h3", "b3", "dso"], 0], [["border", "tso"], 0], [["sun", "b1"], 0], [["tso", "dso"], 1], [["dso", "home1"], 2, 1], [["dso", "home2"], 2, 1]]
  .map(([nodes, stage, local]) => { const pts = nodes.map((n) => mp(NODE[n])); const cum = [0]; for (let j = 1; j < pts.length; j++) cum.push(cum[j - 1] + Math.hypot(pts[j][0] - pts[j - 1][0], pts[j][1] - pts[j - 1][1], pts[j][2] - pts[j - 1][2])); return { pts, cum, len: cum[cum.length - 1], stage, local: !!local }; });
const polyAt = (P, f, o) => { const d = clamp(f) * P.len; let j = 1; while (j < P.cum.length - 1 && P.cum[j] < d) j++; const a = P.pts[j - 1], c = P.pts[j]; const s = (d - P.cum[j - 1]) / (P.cum[j] - P.cum[j - 1] || 1); o[0] = lerp(a[0], c[0], s); o[1] = lerp(a[1], c[1], s); o[2] = lerp(a[2], c[2], s); return o; };
const GSTAGE = [[0.04, 0.3], [0.34, 0.56], [0.6, 0.82]];
const gOn = (u, s) => smooth(GSTAGE[s][0], GSTAGE[s][1], u);
const GO = [0, 0, 0];
def({
  id: "grid", title: "The grid", len: 250, kind: "act",
  cam: { pos: [0.4, 7.4, 15.6], look: [-4.0, -1.0, 0] },
  hud: (u) => (u < GSTAGE[1][0] ? ["1 → 2", "producers feed the national grid"] : u < GSTAGE[2][0] ? ["2 → 3", "Swissgrid hands over to Limmat AG"] : ["3 → 4", "Limmat AG delivers to Zurich homes"]),
  callouts: [
    { at: "tso", t: "Swissgrid", s: "national grid (TSO)", cls: "primary left" },
    { at: "dso", t: "Limmat AG", s: "distributor (DSO) · Zurich", from: 0.3 },
    { at: "homes", t: "Homes", s: "local grid", cls: "primary", from: 0.58 },
  ],
  build() {
    const b = new B();
    fromImage(b, MAP_FILL, b.budget(0.2), { width: MAPW, at: MAPAT, rot: MAPROT, col: C.primarySoft, a: 0.13, s: 0.75, depth: 0.02 });
    fromImage(b, MAP_EDGE, b.budget(0.2), { width: MAPW, at: MAPAT, rot: MAPROT, col: C.primary, a: 0.55, s: 0.8, depth: 0.02 });
    GPATHS.forEach((P) => { for (let j = 1; j < P.pts.length; j++) { const len = P.cum[j] - P.cum[j - 1]; line(b, P.pts[j - 1], P.pts[j], Math.round(b.budget(0.0042) * len), P.local ? C.accent : C.primary, P.local ? 0.6 : 0.45, 0.85, 0.012); } });
    const tso = mp(NODE.tso, 0.32), dso = mp(NODE.dso, 0.3);
    box(b, tso, [0.5, 0.5, 0.5], b.budget(0.012), C.primaryStrong, 0.9, 0.9); shell(b, tso, 0.12, b.budget(0.004), C.primaryStrong, { solid: true });
    shell(b, dso, 0.27, b.budget(0.012), C.accent, { jit: 0.06 });
    ["home1", "home2"].forEach((h) => { const c = mp(NODE[h], 0.2); box(b, c, [0.3, 0.26, 0.3], b.budget(0.004), C.accent, 0.85, 0.85); line(b, [c[0] - 0.18, c[1] + 0.13, c[2]], [c[0], c[1] + 0.32, c[2]], b.budget(0.0012), C.accent, 0.85, 0.85, 0.005); line(b, [c[0] + 0.18, c[1] + 0.13, c[2]], [c[0], c[1] + 0.32, c[2]], b.budget(0.0012), C.accent, 0.85, 0.85, 0.005); });
    ["h1", "h2", "h3"].forEach((h) => shell(b, mp(NODE[h], 0.2), 0.16, b.budget(0.004), C.primarySoft, { solid: true, a: 0.9 }));
    const sun = mp(NODE.sun, 0.3); shell(b, sun, 0.15, b.budget(0.003), C.primaryStrong, { solid: true }); tagAll(b, rays(b, sun, 0.2, 0.5, b.budget(0.004), 12), 3);
    ring(b, mp(NODE.border, 0.12), 0.2, b.budget(0.002), C.primaryStrong, { a: 0.9 });
    // energy packets: a train of particles per path, lit up stage by stage
    const per = Math.round(b.budget(0.14) / GPATHS.length);
    GPATHS.forEach((P, pi) => { for (let j = 0; j < per; j++) { const i = b.put(P.pts[0], P.local ? C.accent : C.primaryStrong, 1, 1.1); if (i >= 0) { b.tag[i] = 10 + pi; b.x1[i] = rnd(); b.x2[i] = gauss() * 0.03; } } });
    // map pins: a thin stem from each labelled node up into the empty space above the map, so the labels sit clear of the lines
    const pin = (p, hgt, col) => { const top = [p[0], p[1] + hgt, p[2]]; line(b, p, top, b.budget(0.004), col, 0.55, 0.8, 0.006); shell(b, top, 0.07, b.budget(0.0015), col, { solid: true }); return top; };
    const hm = mp(NODE.home2, 0.3);
    b.anch.tso = pin(tso, 1.7, C.primaryStrong); b.anch.dso = pin(dso, 2.3, C.accent); b.anch.homes = pin(hm, 1.0, C.accent);
    b.dust(); return b.order();
  },
  dyn(S, t, u, w) {
    const b = S.b;
    for (let i = 0; i < N; i++) {
      const tg = b.tag[i]; if (tg < 10) continue; const P = GPATHS[tg - 10]; const on = gOn(u, P.stage);
      const f = (b.x1[i] + t * (0.32 / Math.max(1.2, P.len))) % 1;    // same speed in world units on every path
      polyAt(P, f, GO); w.p[i * 3] = GO[0] + b.x2[i]; w.p[i * 3 + 1] = GO[1] + 0.05 + Math.abs(b.x2[i]); w.p[i * 3 + 2] = GO[2];
      w.a[i] = on * Math.pow(Math.sin(f * Math.PI), 0.5) * (0.35 + 0.65 * ((b.x1[i] * 7) % 1 < 0.5 ? 1 : 0.4));
    }
  },
});

/* 4. GATE (act): a 24-hour dial. The needle runs from midnight to 11:00, then the 24 bids for tomorrow
   (outer ring) are sealed. Three icons for what nobody knows yet: the price, the others' bids, own demand. */
const GC = [0, 0.2, 0], GR = 2.5;
const gAng = (h) => Math.PI / 2 - (h / 24) * TAU;   // 0:00 at the top, clockwise
const gTime = (u) => lerp(0, 11, ease(smooth(0.04, 0.72, u)));
const gLock = (u) => smooth(0.72, 0.8, u);
const ICONS = [
  ["M11 3a8 8 0 1 0 0 16a8 8 0 1 0 0-16", "m21 21-4.3-4.3"],   // search: the price?
  ["M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2", "M9 3a4 4 0 1 0 0 8a4 4 0 1 0 0-8", "M22 21v-2a4 4 0 0 0-3-3.87", "M16 3.13a4 4 0 0 1 0 7.75"],   // users: others' bids?
  ["M22 12h-2.48a2 2 0 0 0-1.93 1.46l-2.35 8.36a.25.25 0 0 1-.48 0L9.24 2.18a.25.25 0 0 0-.48 0l-2.35 8.36A2 2 0 0 1 4.49 12H2"],   // activity: own demand?
];
const ICY = [2.4, 0.2, -2.0], ICX = 4.4;
def({
  id: "gate", title: "11:00 gate", len: 240, kind: "act",
  cam: { pos: [0.5, 0.6, 25], look: [-4.3, 0.1, 0] },
  hud: (u) => { const T = gTime(u); const m = Math.floor((T % 1) * 60); return [`${String(Math.floor(T)).padStart(2, "0")}:${String(m).padStart(2, "0")}`, gLock(u) > 0.5 ? "gate closed: 24 sealed bids" : "bids still open"]; },
  callouts: [
    { at: "i0", t: "Price?", s: "set at 11:10", cls: "primary" },
    { at: "i1", t: "Others' bids?", s: "sealed", cls: "primary" },
    { at: "i2", t: "Own demand?", s: "known on day D+1", cls: "primary" },
    ...[0, 6, 12, 18].map((h) => ({ at: "h" + h, t: hh(h), cls: "plain" })),
  ],
  build() {
    const b = new B();
    ring(b, GC, GR, b.budget(0.05), C.primarySoft, { vertical: true, dashed: true, a: 0.45 });
    for (let h = 0; h < 24; h++) {
      const a = gAng(h), ca = Math.cos(a), sa = Math.sin(a), major = h % 6 === 0, r0 = major ? GR - 0.5 : GR - 0.28;
      line(b, [GC[0] + ca * r0, GC[1] + sa * r0, 0], [GC[0] + ca * (GR - 0.08), GC[1] + sa * (GR - 0.08), 0], b.budget(major ? 0.005 : 0.0025), h === 11 ? C.accent : C.primary, 0.8, 0.85, 0.008);
      // outer ring: one sealed bid per hour of tomorrow
      const n = b.budget(0.016);
      for (let j = 0; j < n; j++) {
        const aa = gAng(h + 0.5) + rr(-0.1, 0.1) * (TAU / 24) * 4, r = rnd() < 0.6 ? (rnd() < 0.5 ? 2.85 : 3.3) : rr(2.85, 3.3);
        const i = b.put([GC[0] + Math.cos(aa) * r, GC[1] + Math.sin(aa) * r, gauss() * 0.03], C.primary, 0.7, 0.85); if (i >= 0) { b.tag[i] = 2; b.g[i] = h; }
      }
    }
    tagAll(b, ring(b, GC, 3.55, b.budget(0.03), C.accent, { vertical: true, a: 0.8, w: 0.012 }), 4);
    const nd = line(b, [0, 0, 0.1], [0, GR - 0.45, 0.1], b.budget(0.03), C.accent, 0.95, 1, 0.012);
    nd.forEach((i) => { if (i >= 0) { b.tag[i] = 1; } });
    shell(b, GC, 0.14, b.budget(0.006), C.primaryStrong, { solid: true });
    [0, 6, 12, 18].forEach((h) => { const a = gAng(h); b.anch["h" + h] = [GC[0] + Math.cos(a) * (GR - 0.95), GC[1] + Math.sin(a) * (GR - 0.95), 0]; });
    ICONS.forEach((d, k) => { tagAll(b, fromPath(b, d, [24, 24], b.budget(0.055), { stroke: 2.2, width: 1.5, at: [ICX, ICY[k], 0], col: C.primary, a: 0.85 }), 5, k); b.anch["i" + k] = [ICX + 0.55, ICY[k] + 0.4, 0]; });
    b.dust(); return b.order();
  },
  dyn(S, t, u, w) {
    const b = S.b; const a = gAng(gTime(u)), ca = Math.cos(a), sa = Math.sin(a); const lock = gLock(u);
    for (let i = 0; i < N; i++) {
      const tg = b.tag[i]; if (tg < 0) continue;
      if (tg === 1) { const r = b.x1[i] * (GR - 0.45); w.p[i * 3] = GC[0] + ca * r; w.p[i * 3 + 1] = GC[1] + sa * r; continue; }
      if (tg === 2) {   // open bids flicker, sealed bids hold steady and bright
        const fl = 0.18 + 0.22 * (0.5 + 0.5 * Math.sin(t * 2.2 + b.g[i] * 1.7 + PH[i] * 2));
        w.a[i] = lerp(fl, 0.75, lock); const col = lock > 0.5 ? C.primaryStrong : C.primarySoft; w.c[i * 3] = col[0]; w.c[i * 3 + 1] = col[1]; w.c[i * 3 + 2] = col[2]; continue;
      }
      if (tg === 4) { w.a[i] = 0.85 * lock; continue; }
      if (tg === 5) { const k = b.g[i]; w.p[i * 3 + 1] = b.p[i * 3 + 1] + Math.sin(t * 1.1 + k * 2) * 0.06; }
    }
  },
});

/* 5. PIPELINE (act): data -> demand model + price model -> battery optimisation -> bid list. Packets travel stage by stage. */
const PL_ = { d1: [-6.4, 1.6, 0], d2: [-6.4, -1.6, 0], dm: [-2.5, 1.6, 0], pm: [-2.5, -1.6, 0], bat: [1.4, 0, 0], bid: [5.0, 0, 0] };
const PLINK = [["d1", "dm", 0], ["d2", "pm", 0], ["dm", "bat", 1], ["pm", "bat", 1], ["bat", "bid", 2]].map(([a, c, s]) => {
  const p = PL_[a], q = PL_[c]; const x0 = p[0] + (a[0] === "d" ? 0.7 : a === "bat" ? 1.0 : 1.05), x1 = q[0] - (c === "bat" ? 1.0 : c === "bid" ? 0.95 : 1.05);
  return { c: [[x0, p[1], 0], [x0 + 1.2, p[1], 0], [x1 - 1.2, q[1], 0], [x1, q[1], 0]], s };
});
const PSTG = [[0.04, 0.3], [0.32, 0.58], [0.6, 0.86]];
const PO = [0, 0, 0];
def({
  id: "pipeline", title: "Pipeline", len: 250, kind: "act",
  cam: { pos: [2.0, 2.6, 24.5], look: [-4.6, -0.1, 0] },
  hud: (u) => (u < PSTG[1][0] ? ["1 / 3", "data into two models"] : u < PSTG[2][0] ? ["2 / 3", "forecasts into the optimiser"] : ["3 / 3", "plan into the bid list"]),
  callouts: [
    { at: "dm", t: "Demand model", s: "LightGBM + ridge", cls: "primary", from: 0, to: 0.5 },
    { at: "pm", t: "Price model", s: "LightGBM + ridge", cls: "primary", from: 0, to: 0.5 },
    { at: "bat", t: "Battery optimisation", s: "cheapest plan", from: 0.32 },
    { at: "bid", t: "Bid list", s: "24 hours, MWh", cls: "primary left", from: 0.6 },
  ],
  build() {
    const b = new B();
    ["d1", "d2"].forEach((k) => { const c = PL_[k]; [-0.5, 0, 0.5].forEach((dy, j) => ring(b, [c[0], c[1] + dy, c[2]], 0.6, b.budget(0.016), j === 2 ? C.primaryStrong : C.primary, { a: 0.8 })); [0, 1, 2, 3].forEach((q) => { const a = q * Math.PI / 2 + Math.PI / 4; line(b, [c[0] + Math.cos(a) * 0.6, c[1] - 0.5, c[2] + Math.sin(a) * 0.6], [c[0] + Math.cos(a) * 0.6, c[1] + 0.5, c[2] + Math.sin(a) * 0.6], b.budget(0.0025), C.primarySoft, 0.6, 0.8); }); disc(b, [c[0], c[1] + 0.5, c[2]], 0.58, b.budget(0.01), C.primarySoft, 0.25, 0.8); });
    ["dm", "pm"].forEach((k) => { const c = PL_[k]; box(b, c, [2.1, 1.2, 0.7], b.budget(0.03), C.primary, 0.75, 0.85); sheet(b, frame(c[0], c[1], c[2]), 1.7, 0.85, b.budget(0.035), { col: C.primarySoft, alpha: 0.55, outline: 0 }); });
    const bt = PL_.bat; box(b, bt, [2.0, 1.5, 0.8], b.budget(0.04), C.primaryStrong, 0.9, 0.9);
    for (let q = 0; q < 4; q++) box(b, [bt[0] - 0.6 + q * 0.4, bt[1] - 0.1, bt[2]], [0.28, 0.9, 0.3], b.budget(0.012), q < 3 ? C.accent : C.primarySoft, q < 3 ? 0.7 : 0.4, 0.8);
    box(b, [bt[0] + 1.08, bt[1], bt[2]], [0.16, 0.5, 0.3], b.budget(0.004), C.primaryStrong, 0.8, 0.85);
    tagAll(b, sheet(b, frame(PL_.bid[0], PL_.bid[1], PL_.bid[2], 0, -0.25, 0), 1.7, 2.4, b.budget(0.09), { col: C.primary, outline: 0.18, red: [3, 4] }), 3);
    PLINK.forEach((L) => curve(b, L.c[0], L.c[1], L.c[2], L.c[3], b.budget(0.02), C.primarySoft, 0.45, 0.75, 0.008));
    const per = Math.round(b.budget(0.06) / PLINK.length);
    PLINK.forEach((L, li) => { for (let j = 0; j < per; j++) { const i = b.put(L.c[0], li === 4 ? C.accent : C.primaryStrong, 1, 1.1); if (i >= 0) { b.tag[i] = 10 + li; b.x1[i] = rnd() * 0.16; b.x2[i] = gauss() * 0.05; } } });
    b.anch.dm = [PL_.dm[0] - 0.2, PL_.dm[1] + 0.65, 0]; b.anch.pm = [PL_.pm[0] - 0.2, PL_.pm[1] + 0.65, 0]; b.anch.bat = [bt[0], bt[1] + 0.8, 0]; b.anch.bid = [PL_.bid[0] - 0.2, PL_.bid[1] + 1.25, 0];
    b.dust(); return b.order();
  },
  dyn(S, t, u, w) {
    const b = S.b;
    for (let i = 0; i < N; i++) {
      const tg = b.tag[i]; if (tg < 0) continue;
      if (tg === 3) { const row = 1 - (b.p[i * 3 + 1] - PL_.bid[1] + 1.2) / 2.4; w.a[i] = b.a[i] * (0.15 + 0.85 * smooth(PSTG[2][0] + row * 0.2, PSTG[2][0] + row * 0.2 + 0.08, u)); continue; }
      if (tg < 10) continue; const L = PLINK[tg - 10]; const st = PSTG[L.s];
      const f = clamp(smooth(st[0], st[1], u) * 1.16 - b.x1[i]);
      bez(L.c[0], L.c[1], L.c[2], L.c[3], f, PO); w.p[i * 3] = PO[0]; w.p[i * 3 + 1] = PO[1] + b.x2[i]; w.p[i * 3 + 2] = PO[2] + b.x2[i];
      w.a[i] = f > 0.001 && f < 0.999 ? 1 : 0;
    }
  },
});

/* 6. DRIVERS (act): what the demand model uses. Bars rise; past demand towers over the rest. */
const BH = 5.0 / 47.2;
def({
  id: "drivers", title: "Demand drivers", len: 230, kind: "act",
  cam: { pos: [3.5, 2.4, 21], look: [-3.3, -0.2, 0] },
  hud: () => ["47.2 MW", "extra error without past demand"],
  callouts: DRIVERS.map((r, k) => ({ at: "b" + k, t: r[0], s: r[1].toFixed(1) + " MW", cls: k === 0 ? "plain accent" : "plain" })),
  build() {
    const b = new B(); const tot = DRIVERS.reduce((s, r) => s + 0.25 + r[1] * BH, 0); const all = b.budget(0.66);
    DRIVERS.forEach((r, k) => {
      const x = -1.2 + k * 2.1; const per = Math.round((all * (0.25 + r[1] * BH)) / tot);
      for (let j = 0; j < per; j++) {
        const h = rnd(); let px = rr(-0.45, 0.45), pz = rr(-0.45, 0.45);
        if (rnd() < 0.7) { if (rnd() < 0.5) px = rnd() < 0.5 ? -0.45 : 0.45; else pz = rnd() < 0.5 ? -0.45 : 0.45; }
        const i = b.put([x + px, -3 + h * r[1] * BH, pz], k === 0 ? C.accent : C.primary, k === 0 ? 0.5 : 0.75, 0.9);
        if (i >= 0) { b.tag[i] = k; b.x1[i] = h; b.x2[i] = r[1] * BH; }
      }
      b.anch["b" + k] = [x, -3.65, 0.6];
    });
    line(b, [-2.2, -3, 0.5], [7.6, -3, 0.5], b.budget(0.03), C.muted, 0.7, 0.8);
    b.dust(); return b.order();
  },
  dyn(S, t, u, w) {
    const b = S.b;
    for (let i = 0; i < N; i++) {
      const k = b.tag[i]; if (k < 0) continue;
      const g = easeOut(clamp((u - 0.05 - k * 0.12) / 0.45));
      w.p[i * 3 + 1] = -3 + b.x1[i] * b.x2[i] * g; w.a[i] = b.a[i] * (0.2 + 0.8 * g);
    }
  },
  live(u) { const el = document.querySelector('[data-live="drv"]'); if (el) el.textContent = (47.2 * easeOut(clamp((u - 0.05) / 0.45))).toFixed(1); },
});

/* 7. DEMANDDAY (act): Mon 12 Oct 2026. Bid columns (forecast locked at 11:00) stand; reality (day D+1)
   draws in hour by hour, and each miss shows as an accent tick between bid and reality. */
const DX = (h) => lerp(-4.9, 4.9, h / 23), DY = (v) => -2.75 + ((v - 185) / (355 - 185)) * 4.2;
const dCur = (u) => lerp(-0.6, 23.6, clamp(u / 0.9));
def({
  id: "demandday", title: "Forecast vs reality", len: 240, kind: "act",
  cam: { pos: [2.6, 1.2, 21.5], look: [-4.6, -0.6, 0] },
  hud: (u) => { const h = clamp(Math.floor(dCur(u)), 0, 23); return [hh(h), `bid ${Math.round(DEM_BID[h])} · actual ${Math.round(DEM_ACT[h])} MW`]; },
  callouts: [
    { at: "bid", t: "Bid", s: "forecast at 10:00, locked at 11:00", cls: "primary" },
    { at: "act", t: "Reality", s: "day D+1", from: 0.35 },
  ],
  build() {
    const b = new B(); const per = Math.round(b.budget(0.42) / 24);
    for (let h = 0; h < 24; h++) {
      const x = DX(h), top = DY(DEM_BID[h]), base = -2.75;
      for (let j = 0; j < per; j++) {
        const cap = rnd() < 0.3; const y = cap ? top + gauss() * 0.012 : lerp(base, top, rnd());
        b.put([x + rr(-0.13, 0.13), y, rr(-0.13, 0.13)], cap ? C.primary : C.primarySoft, cap ? 0.8 : 0.24, 0.85);
      }
    }
    const nA = b.budget(0.16);
    for (let j = 0; j < nA; j++) {
      const q = rnd() * 23; const k = Math.floor(q), fr = q - k; const v = lerp(DEM_ACT[k], DEM_ACT[Math.min(23, k + 1)], fr);
      const i = b.put([DX(q), DY(v) + gauss() * 0.014, 0.4 + gauss() * 0.02], C.primaryStrong, 0.95, 1); if (i >= 0) { b.tag[i] = 1; b.x1[i] = q; }
    }
    for (let h = 0; h < 24; h++) { const ids = line(b, [DX(h), DY(DEM_BID[h]), 0.4], [DX(h), DY(DEM_ACT[h]), 0.4], Math.max(8, Math.round(Math.abs(DY(DEM_BID[h]) - DY(DEM_ACT[h])) * 260)), C.accent, 0.95, 1.05, 0.012); ids.forEach((i) => { if (i >= 0) { b.tag[i] = 1; b.x1[i] = h; } }); }
    line(b, [-5.3, -2.75, 0], [5.3, -2.75, 0], b.budget(0.02), C.muted, 0.6, 0.8);
    b.anch.bid = [DX(10.5), DY(DEM_BID[10]) + 0.15, 0]; b.anch.act = [DX(15), DY(DEM_ACT[15]) - 0.05, 0.4];
    b.dust(); return b.order();
  },
  dyn(S, t, u, w) {
    const b = S.b; const c = dCur(u);
    for (let i = 0; i < N; i++) { if (b.tag[i] !== 1) continue; w.a[i] = b.a[i] * smooth(b.x1[i] - 0.05, b.x1[i] + 0.4, c); }
  },
});

/* 8. PRICECHANGE (act): the price level 2019..2026 (p10..p90 band per fortnight of 4-hour blocks) collapses into
   the day-to-day change, on the same scale. Error 41.0 -> 12.6 EUR/MWh. */
// [p10, median, p90] of the 4-hour block price, and [p10, p90] of its change vs the day before, per fortnight, Jan 2019 .. Oct 2026
const PLB = [[46,60,69,-5,16],[51,61,71,-9,8],[55,64,69,-5,10],[52,66,85,-15,16],[47,57,69,-7,11],[45,52,62,-6,5],[39,49,57,-5,6],[39,46,53,-4,4],[30,43,50,-13,7],[27,37,44,-9,9],[19,32,44,-11,14],[31,40,46,-6,19],[29,38,43,-6,4],[32,39,44,-4,7],[38,44,50,-5,5],[31,41,49,-7,6],[17,32,39,-13,12],[30,38,44,-11,13],[28,42,51,-16,10],[34,40,46,-4,9],[32,40,46,-7,4],[20,33,42,-17,16],[15,34,41,-9,12],[25,35,43,-9,12],[24,35,39,-10,5],[21,32,38,-10,5],[22,31,36,-9,5],[31,36,44,-5,7],[32,41,47,-8,5],[35,42,52,-10,6],[35,40,42,-4,5],[15,36,42,-13,6],[25,30,35,-6,7],[28,31,38,-5,5],[30,39,48,-6,7],[29,34,42,-3,5],[29,37,42,-9,6],[32,41,49,-7,8],[30,42,50,-9,7],[31,42,49,-8,11],[27,37,47,-8,8],[29,39,51,-6,10],[26,38,53,-8,9],[29,38,54,-10,11],[35,44,53,-7,10],[40,49,57,-5,6],[41,51,63,-8,8],[38,46,54,-6,7],[42,50,59,-6,6],[37,46,52,-5,5],[28,39,49,-8,4],[17,32,39,-7,11],[28,38,43,-7,8],[38,44,48,-5,5],[40,43,45,-2,3],[40,45,58,-6,4],[34,41,44,-5,4],[31,36,43,-5,5],[28,34,37,-5,4],[28,33,37,-5,4],[25,33,39,-7,7],[23,34,45,-7,7],[23,32,36,-11,5],[11,24,34,-11,7],[8,19,26,-10,4],[12,22,27,-12,10],[10,20,26,-7,11],[2,19,24,-13,16],[7,15,22,-7,8],[7,19,25,-8,7],[15,22,25,-6,6],[10,20,26,-9,7],[0,18,24,-14,5],[7,20,23,-9,13],[6,21,26,-10,7],[18,25,33,-5,9],[19,30,35,-6,9],[21,31,38,-10,5],[14,31,39,-15,7],[25,35,42,-7,11],[27,36,43,-6,5],[22,34,40,-9,3],[28,34,39,-5,7],[28,33,40,-5,3],[29,35,42,-5,5],[23,34,43,-7,6],[31,37,47,-8,16],[32,43,56,-8,8],[35,44,52,-8,12],[36,48,64,-9,15],[31,44,61,-10,14],[22,43,60,-17,12],[25,36,45,-9,12],[36,44,55,-11,11],[26,42,50,-16,9],[20,35,45,-11,8],[29,38,46,-5,14],[29,40,50,-10,8],[32,42,47,-8,12],[40,49,59,-5,14],[43,53,77,-10,14],[42,54,99,-13,17],[42,53,62,-7,7],[22,39,57,-15,7],[38,52,58,-6,16],[52,61,80,-7,17],[55,64,87,-14,14],[46,59,68,-7,4],[42,57,71,-7,9],[42,52,63,-8,8],[46,60,80,-15,15],[40,52,62,-13,7],[41,51,56,-7,11],[45,53,59,-5,6],[42,54,60,-13,6],[50,60,69,-8,16],[49,60,69,-10,6],[39,50,63,-10,7],[19,63,75,-10,41],[62,74,87,-12,15],[48,72,84,-17,10],[50,66,75,-14,13],[18,60,75,-37,19],[45,63,74,-22,27],[15,63,82,-25,21],[44,66,79,-17,20],[53,67,77,-12,11],[37,74,83,-32,12],[64,76,91,-13,15],[67,84,96,-11,9],[75,89,98,-8,11],[75,88,101,-13,16],[51,84,97,-23,10],[66,83,99,-15,19],[44,69,91,-29,33],[23,80,97,-40,17],[54,85,105,-21,40],[61,79,103,-16,25],[82,92,105,-11,14],[95,109,126,-11,14],[109,130,142,-16,14],[125,151,181,-26,25],[112,146,169,-22,28],[123,157,184,-30,21],[130,192,276,-64,86],[162,206,231,-29,31],[186,220,238,-31,22],[173,206,249,-25,21],[164,187,222,-23,26],[172,195,231,-19,27],[196,233,274,-19,28],[214,260,330,-34,49],[214,264,336,-52,50],[217,253,328,-39,67],[272,325,401,-13,51],[191,374,474,-113,40],[68,155,215,-48,14],[139,206,246,-21,86],[198,231,294,-29,30],[192,220,261,-21,24],[217,246,305,-28,41],[192,211,250,-21,11],[179,206,233,-22,19],[171,195,216,-11,10],[177,209,258,-39,50],[251,325,388,-28,66],[267,385,582,-144,149],[229,265,317,-30,14],[205,245,284,-40,24],[244,295,331,-12,47],[211,256,339,-62,29],[144,211,264,-48,26],[126,183,217,-40,64],[186,230,257,-27,53],[184,221,249,-35,17],[171,201,225,-30,27],[169,203,239,-35,30],[148,166,200,-28,39],[168,200,235,-24,34],[164,180,205,-22,21],[204,250,310,-28,66],[272,318,388,-46,60],[257,337,379,-70,43],[312,371,398,-40,53],[281,386,434,-82,54],[328,409,471,-82,116],[355,442,513,-96,74],[271,420,484,-92,61],[302,366,432,-44,80],[375,490,580,-88,84],[534,603,687,-89,97],[397,581,759,-119,90],[337,426,552,-73,109],[250,413,490,-100,62],[276,368,433,-54,80],[230,332,470,-118,81],[159,246,324,-104,78],[115,230,308,-77,55],[103,153,204,-40,45],[83,108,128,-16,27],[109,135,171,-44,55],[152,175,206,-16,32],[189,236,277,-27,39],[183,265,308,-60,49],[281,342,462,-45,86],[327,382,464,-35,52],[270,373,514,-86,59],[102,219,282,-61,1],[4,40,113,-47,22],[110,140,162,-23,83],[144,167,184,-11,26],[145,169,193,-25,24],[147,173,220,-21,10],[140,158,178,-14,11],[144,161,188,-13,20],[130,151,174,-14,13],[127,144,161,-9,10],[136,151,168,-13,11],[112,134,157,-15,19],[98,122,140,-16,16],[95,110,130,-17,17],[95,110,129,-11,21],[103,127,150,-20,19],[88,124,142,-27,20],[101,126,136,-24,17],[94,111,127,-15,16],[80,96,110,-12,8],[83,98,116,-16,20],[56,91,107,-29,20],[47,84,102,-27,23],[19,74,90,-23,33],[50,84,98,-26,16],[80,104,123,-19,16],[79,110,136,-22,12],[14,98,114,-64,13],[68,92,120,-11,22],[29,97,116,-36,17],[50,90,107,-30,46],[68,89,102,-23,10],[51,75,90,-27,31],[59,79,106,-18,25],[73,97,116,-14,30],[95,115,150,-21,23],[90,104,124,-20,14],[82,102,119,-15,12],[88,105,127,-18,15],[54,92,108,-30,30],[82,102,118,-16,23],[84,93,112,-21,21],[104,122,140,-22,28],[54,116,149,-30,22],[62,114,142,-45,38],[18,64,111,-52,51],[86,102,124,-9,57],[82,111,128,-34,16],[105,121,133,-10,24],[109,129,194,-18,30],[87,113,139,-21,14],[68,95,119,-18,17],[9,80,94,-37,9],[6,21,65,-31,34],[15,76,97,-5,31],[87,101,123,-8,10],[75,89,111,-11,12],[64,76,84,-11,5],[63,78,88,-18,9],[63,76,87,-10,18],[61,68,82,-11,9],[55,62,72,-6,7],[59,69,79,-10,11],[69,76,88,-7,12],[63,73,86,-11,7],[18,74,96,-24,10],[52,73,84,-18,45],[10,55,74,-32,35],[7,64,84,-39,39],[36,74,95,-23,56],[31,81,97,-34,17],[20,66,92,-37,49],[15,81,99,-39,26],[9,48,74,-26,24],[30,80,89,-19,21],[28,78,84,-32,12],[13,69,81,-37,22],[9,59,66,-19,30],[23,48,68,-30,31],[19,51,62,-17,10],[-5,37,51,-28,27],[15,49,59,-27,37],[14,49,58,-17,23],[27,49,59,-28,27],[22,41,48,-7,12],[24,45,50,-12,10],[42,62,73,-8,23],[6,69,97,-36,31],[34,99,116,-25,58],[77,98,130,-31,31],[49,85,108,-36,30],[44,91,103,-12,14],[29,79,101,-24,30],[56,84,107,-25,27],[28,71,100,-45,27],[30,76,99,-60,64],[73,100,121,-27,57],[81,108,131,-25,35],[105,118,147,-14,26],[111,124,156,-17,16],[116,130,143,-10,15],[108,130,144,-22,15],[112,129,149,-15,39],[106,141,242,-57,35],[92,114,124,-12,9],[86,113,128,-14,19],[103,120,133,-19,24],[108,125,138,-14,8],[121,139,177,-17,23],[127,146,191,-19,18],[125,138,152,-11,10],[135,150,169,-11,24],[133,160,183,-22,12],[125,146,159,-14,9],[116,136,158,-15,14],[80,124,145,-25,15],[103,125,146,-15,16],[90,124,145,-18,22],[95,120,145,-16,25],[33,110,128,-39,13],[10,96,126,-19,36],[51,93,114,-26,24],[30,92,120,-31,28],[-3,74,106,-32,33],[35,89,109,-34,33],[7,83,110,-19,20],[19,97,113,-35,31],[1,79,98,-31,34],[6,67,99,-39,30],[-2,57,87,-13,25],[2,81,117,-27,22],[11,81,116,-30,35],[69,96,137,-22,37],[48,96,111,-22,14],[62,98,114,-15,10],[78,93,109,-13,15],[37,86,102,-30,10],[9,79,103,-25,30],[18,90,111,-17,20],[41,93,106,-15,26],[44,95,116,-21,23],[65,96,111,-29,27],[85,103,122,-15,20],[83,96,109,-20,13],[85,103,113,-16,14],[83,100,121,-14,12],[84,109,125,-12,20],[99,115,135,-11,9],[79,113,126,-26,9],[85,105,120,-17,15],[95,104,124,-6,11],[100,114,130,-9,5],[106,119,138,-5,16],[102,119,197,-13,26],[100,121,157,-12,25],[101,112,126,-5,9],[100,116,128,-9,8],[96,105,121,-10,4],[98,105,116,-6,8],[107,119,139,-9,31],[119,132,147,-12,12],[127,144,171,-24,17],[117,142,168,-18,15],[108,129,150,-12,12],[96,114,137,-15,11],[93,107,118,-14,12],[88,103,112,-7,15],[93,129,155,-16,25],[129,141,158,-11,23],[111,144,167,-32,13],[99,141,157,-35,20],[13,126,150,-66,25],[-4,96,131,-31,61],[60,117,141,-26,20],[-21,90,122,-64,33],[-32,94,124,-36,58],[88,125,143,-27,44],[70,122,139,-27,19],[13,125,149,-28,19],[16,116,153,-26,39],[42,104,134,-46,36],[11,105,133,-53,56],[29,110,137,-17,52],[61,126,177,-29,36],[0,109,145,-37,16],[31,116,147,-23,39],[73,137,168,-32,22],[47,143,168,-29,34],[67,154,174,-27,32],[47,152,175,-29,23],[65,154,182,-36,28],[126,163,184,-29,21],[77,147,171,-23,29],[115,150,182,-32,23],[123,180,207,-29,40],[101,182,219,-39,58],[100,188,219,-47,40],[150,190,225,-41,36],[175,205,227,-22,28],[189,222,237,-11,24],[207,232,257,-14,26],[228,259,292,-30,32]];
const QX = (k) => lerp(-5.2, 6.2, k / (PLB.length - 1)), QSC = 5.4 / 500, QL0 = -2.6, QC0 = -0.4;
const qMix = (u) => ease(smooth(0.18, 0.78, u));
def({
  id: "pricechange", title: "Price change", len: 240, kind: "act",
  cam: { pos: [3.2, 1.2, 25], look: [-4.9, 0.2, 0] },
  hud: (u) => { const m = qMix(u); return [`${lerp(41.0, 12.6, m).toFixed(1)} €/MWh`, m < 0.5 ? "error predicting the price level" : "error predicting the change"]; },
  callouts: [
    { at: "lvl", t: "Price level", s: "4-hour blocks, 2019 to 2026", cls: "primary", from: 0, to: 0.22 },
    { at: "chg", t: "Change vs today", s: "same block, next day", cls: "left", from: 0.75 },
  ],
  build() {
    const b = new B(); const per = Math.floor(b.budget(0.6) / PLB.length);
    PLB.forEach((r, k) => {
      const x = QX(k);
      for (let j = 0; j < per; j++) {
        const f = rnd(); const mid = j < per * 0.22;
        const yL = mid ? r[1] : lerp(r[0], r[2], f), yC = mid ? (r[3] + r[4]) / 2 : lerp(r[3], r[4], f);
        const i = b.put([x + rr(-0.012, 0.012), QL0 + yL * QSC, rr(-0.25, 0.25) * (mid ? 0.1 : 1)], mid ? C.primary : C.primarySoft, mid ? 0.7 : 0.26, mid ? 0.9 : 0.8);
        if (i >= 0) { b.tag[i] = mid ? 1 : 0; b.x1[i] = QL0 + yL * QSC; b.x2[i] = QC0 + yC * QSC; }
      }
    });
    line(b, [-5.5, QL0, 0], [6.5, QL0, 0], b.budget(0.02), C.muted, 0.5, 0.8);
    // ghost of the level median: stays behind so the two scales can be compared
    const ng = b.budget(0.07); for (let j = 0; j < ng; j++) { const q = rnd() * (PLB.length - 1); const k = Math.floor(q), fr = q - k; const v = lerp(PLB[k][1], PLB[Math.min(PLB.length - 1, k + 1)][1], fr); const i = b.put([lerp(-5.2, 6.2, q / (PLB.length - 1)), QL0 + v * QSC, 0], C.muted, 0.4, 0.75); if (i >= 0) b.tag[i] = 3; }
    tagAll(b, line(b, [-5.5, QC0, 0], [6.5, QC0, 0], b.budget(0.025), C.accent, 0.6, 0.85), 2);
    b.anch.lvl = [QX(Math.round(PLB.length * 0.47)), QL0 + 3.4, 0]; b.anch.chg = [QX(PLB.length - 30), QC0 + 0.6, 0];
    b.dust(); return b.order();
  },
  dyn(S, t, u, w) {
    const b = S.b; const m = qMix(u);
    for (let i = 0; i < N; i++) {
      const tg = b.tag[i]; if (tg < 0) continue;
      if (tg === 2) { w.a[i] = 0.6 * smooth(0.55, 0.85, m); continue; }
      if (tg === 3) { w.a[i] = 0.4 * smooth(0.3, 0.7, m); continue; }
      w.p[i * 3 + 1] = lerp(b.x1[i], b.x2[i], m);
      if (tg === 1) { const col = m > 0.6 ? C.accent : C.primary; w.c[i * 3] = col[0]; w.c[i * 3 + 1] = col[1]; w.c[i * 3 + 2] = col[2]; }
    }
  },
});

/* 9. BATTERY (act): Sun 11 Oct 2026. 24 hourly price columns; a cursor walks the day and the battery fills
   in the midday dip (13:00 to 15:00, accent) and empties into the 08:00 and 19:00 peaks. */
const BX = (h) => lerp(-4.4, 2.4, h / 23), BBASE = -2.6, BSC = 4.4 / 239;
const BAT = { c: [5.0, BBASE, 0], r: 0.9, h: 4.6 };   // 0..40 MWh over h
const bHour = (u) => lerp(0, 24, clamp(u / 0.92));
const bSoc = (H) => { const h = Math.min(23, Math.floor(H)), f = H - Math.floor(H); const s0 = h === 0 ? 20 : DAY_SOC[h - 1]; return H >= 24 ? DAY_SOC[23] : lerp(s0, DAY_SOC[h], f); };
const BO = [0, 0, 0];
const bStream = (k) => { const top = [BX(k), BBASE + DAY_PRICE[k] * BSC + 0.2, 0], bt = [BAT.c[0], BAT.c[1] + BAT.h + 0.25, 0]; return k === 13 || k === 14 ? [top, [top[0] + 1, top[1] + 2.2, 0], [bt[0] - 1.2, bt[1] + 1.8, 0], bt] : [bt, [bt[0] - 1.2, bt[1] + 1.8, 0], [top[0] + 1, top[1] + 1.8, 0], top]; };
def({
  id: "battery", title: "Battery plan", len: 250, kind: "act",
  cam: { pos: [2.6, 2.0, 23], look: [-4.6, 0.0, 0] },
  hud: (u) => { const H = bHour(u); const h = clamp(Math.floor(H), 0, 23); return [`${hh(h)} · ${DAY_PRICE[h]} €/MWh`, `battery ${bSoc(H).toFixed(1)} MWh`]; },
  callouts: [
    { at: "chg", t: "Charge", s: "13:00 to 15:00 · 45 to 50 €", from: 0.5 },
    { at: "dis", t: "Discharge", s: "19:00 · 239 €", cls: "primary left", from: 0.76 },
    { at: "bat", t: "Battery", s: "20 MW · 4 to 36 MWh", cls: "primary left" },
  ],
  build() {
    const b = new B(); const tot = DAY_PRICE.reduce((s, p) => s + 0.3 + p * BSC, 0); const all = b.budget(0.4);
    DAY_PRICE.forEach((p, k) => {
      const x = BX(k), hgt = p * BSC, n = Math.round((all * (0.3 + hgt)) / tot); const chg = k === 13 || k === 14, dis = k === 8 || k === 19;
      for (let j = 0; j < n; j++) {
        const cap = rnd() < 0.22; const px = rr(-0.08, 0.08), pz = rr(-0.08, 0.08);
        const i = b.put([x + px, BBASE + (cap ? hgt + gauss() * 0.012 : rnd() * hgt), pz], chg ? C.accent : dis ? C.primaryStrong : cap ? C.primary : C.primarySoft, cap ? 0.9 : chg || dis ? 0.6 : 0.4, 0.85);
        if (i >= 0) { b.tag[i] = 0; b.g[i] = k; }
      }
    });
    line(b, [BX(0) - 0.4, BBASE, 0.3], [BX(23) + 0.4, BBASE, 0.3], b.budget(0.015), C.muted, 0.6, 0.8);
    tagAll(b, line(b, [0, BBASE - 0.3, 0.4], [0, BBASE + 4.9, 0.4], b.budget(0.02), C.primaryStrong, 0.45, 0.85), 1);
    // battery: rings, walls, limit marks at 4 and 36 MWh, and a fill that follows the state of charge
    const yb = BAT.c[1];
    [0, 1].forEach((e) => ring(b, [BAT.c[0], yb + e * BAT.h, 0], BAT.r, b.budget(0.012), C.primary, { a: 0.8 }));
    [4, 36].forEach((m) => ring(b, [BAT.c[0], yb + (m / 40) * BAT.h, 0], BAT.r + 0.05, b.budget(0.006), C.muted, { a: 0.6, dashed: true }));
    for (let q = 0; q < 8; q++) { const a = (q / 8) * TAU; line(b, [BAT.c[0] + Math.cos(a) * BAT.r, yb, Math.sin(a) * BAT.r], [BAT.c[0] + Math.cos(a) * BAT.r, yb + BAT.h, Math.sin(a) * BAT.r], b.budget(0.002), C.primarySoft, 0.5, 0.8); }
    const nf = b.budget(0.16);
    for (let j = 0; j < nf; j++) { const a = rnd() * TAU, r = BAT.r * 0.92 * Math.sqrt(rnd()), f = rnd(); const i = b.put([BAT.c[0] + Math.cos(a) * r, yb + f * BAT.h, Math.sin(a) * r], C.primary, 0.32, 0.85); if (i >= 0) { b.tag[i] = 2; b.x1[i] = f; } }
    // energy streams: into the battery from the cheap hours, out of it into the peaks
    [13, 14, 8, 19].forEach((k) => { const n = b.budget(0.012); for (let j = 0; j < n; j++) { const i = b.put(bStream(k)[0], k === 13 || k === 14 ? C.accent : C.primaryStrong, 1, 1.05); if (i >= 0) { b.tag[i] = 3; b.g[i] = k; b.x1[i] = rnd(); b.x2[i] = gauss() * 0.04; } } });
    b.anch.chg = [BX(13.5), BBASE + 50 * BSC + 0.3, 0]; b.anch.dis = [BX(19), BBASE + 239 * BSC + 0.25, 0]; b.anch.bat = [BAT.c[0], yb + BAT.h + 0.1, 0];
    b.dust(); return b.order();
  },
  dyn(S, t, u, w) {
    const b = S.b; const H = bHour(u); const cx = BX(clamp(H, 0, 23.4)); const lvl = bSoc(H) / 40;
    for (let i = 0; i < N; i++) {
      const tg = b.tag[i]; if (tg < 0) continue;
      if (tg === 0) { const on = H >= b.g[i] ? 1 : 0.25; w.a[i] = b.a[i] * on; continue; }
      if (tg === 1) { w.p[i * 3] = cx; w.a[i] = 0.45 * (1 - smooth(0.92, 1, u / 0.92)); continue; }
      if (tg === 2) { const inn = b.x1[i] <= lvl; w.a[i] = inn ? 0.36 : 0.025; const col = b.x1[i] > lvl - 0.035 && inn ? C.accent : C.primary; w.c[i * 3] = col[0]; w.c[i * 3 + 1] = col[1]; w.c[i * 3 + 2] = col[2]; continue; }
      if (tg === 3) {
        const k = b.g[i]; const act = smooth(k - 0.1, k + 0.15, H) * (1 - smooth(k + 0.9, k + 1.2, H));
        const c = bStream(k); const f = (b.x1[i] + t * 0.45) % 1; bez(c[0], c[1], c[2], c[3], f, BO);
        w.p[i * 3] = BO[0] + b.x2[i]; w.p[i * 3 + 1] = BO[1] + b.x2[i]; w.p[i * 3 + 2] = BO[2]; w.a[i] = act * Math.sin(f * Math.PI);
      }
    }
  },
});

/* 10. SAVINGS (act): 13 months of real settlement. Each bar: forecast part (structure colour) under the battery part (accent). */
const SV = { x: (k) => -4.3 + k * 0.86, base: -2.9, sc: 5.2 / 1300 };
const svG = (u, k) => easeOut(clamp((u - 0.04 - k * 0.052) / 0.22));
const svSum = (u) => SAVE.reduce((s, r, k) => s + (r[0] + r[1]) * svG(u, k), 0);
def({
  id: "savings", title: "Savings", len: 240, kind: "act",
  cam: { pos: [3.0, 2.4, 21], look: [-2.8, -0.2, 0] },
  hud: (u) => [`CHF ${(svSum(u) / 1000).toFixed(2)} M`, "saved vs naive planning, cumulative"],
  callouts: [
    { at: "s0", t: "Oct 2025", cls: "plain" },
    { at: "s1", t: "Oct 2026", cls: "plain" },
    { at: "apr", t: "CHF 1.30 M", s: "Apr 2026, best month", cls: "primary left", from: 0.45 },
  ],
  build() {
    const b = new B(); const tot = SAVE.reduce((s, r) => s + 0.3 + (r[0] + r[1]) * SV.sc, 0); const all = b.budget(0.62);
    SAVE.forEach((r, k) => {
      const x = SV.x(k), hf = r[0] * SV.sc, hb = r[1] * SV.sc, n = Math.round((all * (0.3 + hf + hb)) / tot);
      for (let j = 0; j < n; j++) {
        const y = rnd() * (hf + hb); const bat = y > hf; let px = rr(-0.25, 0.25), pz = rr(-0.25, 0.25);
        if (rnd() < 0.7) { if (rnd() < 0.5) px = rnd() < 0.5 ? -0.25 : 0.25; else pz = rnd() < 0.5 ? -0.25 : 0.25; }
        const i = b.put([x + px, SV.base + y, pz], bat ? C.accent : C.primary, bat ? 0.75 : 0.45, 0.88);
        if (i >= 0) { b.tag[i] = k; b.x1[i] = y; }
      }
    });
    line(b, [-4.9, SV.base, 0.4], [6.7, SV.base, 0.4], b.budget(0.02), C.muted, 0.6, 0.8);
    b.anch.s0 = [SV.x(0), SV.base - 0.55, 0.4]; b.anch.s1 = [SV.x(12), SV.base - 0.55, 0.4]; b.anch.apr = [SV.x(6) - 0.2, SV.base + 1298 * SV.sc + 0.15, 0];
    b.dust(); return b.order();
  },
  dyn(S, t, u, w) {
    const b = S.b;
    for (let i = 0; i < N; i++) { const k = b.tag[i]; if (k < 0) continue; const g = svG(u, k); w.p[i * 3 + 1] = SV.base + b.x1[i] * g; w.a[i] = b.a[i] * (0.2 + 0.8 * g); }
  },
  live(u) { const el = document.querySelector('[data-live="save"]'); if (el) el.textContent = (svSum(u) / 1000).toFixed(2); },
});

/* 11. END: a lightning bolt, the mark of electricity, inside a dashed ring. Sparks run out from it; the bolt sways and flickers. */
const ZAP = ["M4 14a1 1 0 0 1-.78-1.63l9.9-10.2a.5.5 0 0 1 .86.46l-1.92 6.02A1 1 0 0 0 13 10h7a1 1 0 0 1 .78 1.63l-9.9 10.2a.5.5 0 0 1-.86-.46l1.92-6.02A1 1 0 0 0 11 14z"];
const ZC = [0, 0.1, 0];
const SPK = Array.from({ length: 34 }, () => [rr(0, TAU), rr(0.25, 0.6), rr(2.1, 2.45)]);   // irregular spark directions, lengths, start radii
def({
  id: "end", title: "Demo", len: 170,
  cam: { pos: [0, -1.8, 22], look: [0, -2.9, 0] },
  hud: () => ["CHF 4.2 M", "saved, Oct 2025 to Oct 2026"],
  build() {
    const b = new B();
    tagAll(b, fromPath(b, ZAP, [24, 24], b.budget(0.36), { width: 4.4, at: ZC, col: C.primaryStrong, a: 0.62, depth: 0.12 }), 0);
    tagAll(b, fromPath(b, ZAP, [24, 24], b.budget(0.1), { width: 4.4, at: [ZC[0], ZC[1], 0.15], stroke: 0.55, col: C.accent, a: 0.9 }), 0);
    ring(b, ZC, 3.0, b.budget(0.06), C.primarySoft, { vertical: true, dashed: true, a: 0.5 });
    const ns = b.budget(0.12);   // sparks: short streaks running outward between the bolt and the ring
    for (let j = 0; j < ns; j++) { const i = b.put(ZC, rnd() < 0.35 ? C.accent : C.primary, 1, 0.9); if (i >= 0) { b.tag[i] = 2; b.x1[i] = rnd(); b.g[i] = Math.floor(rnd() * SPK.length); b.x3[i] = gauss() * 0.02; } }
    b.dust(); return b.order();
  },
  dyn(S, t, u, w) {
    const b = S.b; const a = Math.sin(t * 0.5) * 0.3, ca = Math.cos(a), sa = Math.sin(a); const fl = 0.85 + 0.15 * Math.sin(t * 7.3) * Math.sin(t * 3.1);
    for (let i = 0; i < N; i++) {
      const tg = b.tag[i]; if (tg < 0) continue;
      if (tg === 0) { const x = b.p[i * 3] - ZC[0], z = b.p[i * 3 + 2]; w.p[i * 3] = ZC[0] + x * ca - z * sa; w.p[i * 3 + 2] = x * sa + z * ca; w.a[i] = b.a[i] * fl; continue; }
      const sp = SPK[b.g[i]]; const f = (b.x1[i] * 0.35 + t * 0.6 + b.g[i] * 0.37) % 1, r = sp[2] + f * sp[1], ang = sp[0] + b.x3[i];
      w.p[i * 3] = ZC[0] + Math.cos(ang) * r; w.p[i * 3 + 1] = ZC[1] + Math.sin(ang) * r; w.p[i * 3 + 2] = 0; w.a[i] = Math.sin(f * Math.PI) * 0.8;
    }
  },
});
