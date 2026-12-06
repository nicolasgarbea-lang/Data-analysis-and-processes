/* engine.js: renderer, scroll timeline, morph, camera, panels, callouts, chrome.
   Content-agnostic. Edit scenes.js / index.html / style.css instead.
   Change this file only to add a new engine feature, then document it in references/reference.md. */

if (!scenes.length) throw new Error("scenes.js defined no scenes");

// fromText needs the font loaded; fromImage needs images decoded. Wait for both before building.
try { await document.fonts.load('500 180px Geist'); await document.fonts.ready; } catch (e) { console.warn("font wait failed", e); }
await Promise.all(PRELOAD);

/* ---------- build every scene once, up front ---------- */
scenes.forEach((S) => {
  S.b = S.build();
  if (S.b.n !== N) console.warn(`scene ${S.id}: filled ${S.b.n}/${N}. End build() with b.dust(); return b.order();`);
  // w = working copy dyn() writes into; f = spun copy. Static scenes use b directly.
  if (S.dyn || S.spin) { S.w = { p: S.b.p.slice(), c: S.b.c.slice(), a: S.b.a.slice(), s: S.b.s.slice() }; S.f = S.spin ? { p: new Float32Array(N * 3), c: null, a: null, s: null } : S.w; }
});

/* ---------- three.js: one Points object, custom shader ---------- */
const canvas = document.getElementById("gl");
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: true, powerPreference: "high-performance" });
const DPR = Math.min(devicePixelRatio || 1, 2);
renderer.setPixelRatio(DPR);
const scene3 = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(FOV, innerWidth / innerHeight, 0.1, 200);

const geo = new THREE.BufferGeometry();
const P = new Float32Array(N * 3), CO = new Float32Array(N * 3), AL = new Float32Array(N), SZ = new Float32Array(N);
geo.setAttribute("position", new THREE.BufferAttribute(P, 3).setUsage(THREE.DynamicDrawUsage));
geo.setAttribute("acol", new THREE.BufferAttribute(CO, 3).setUsage(THREE.DynamicDrawUsage));
geo.setAttribute("aalpha", new THREE.BufferAttribute(AL, 1).setUsage(THREE.DynamicDrawUsage));
geo.setAttribute("asize", new THREE.BufferAttribute(SZ, 1).setUsage(THREE.DynamicDrawUsage));
geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 100);
// Size shrinks with depth; alpha fades far (uFar) and very near; soft round sprite.
// Blending follows ADDITIVE in core.js (dark grounds: additive, light grounds: normal).
const mat = new THREE.ShaderMaterial({
  transparent: true, depthWrite: false, depthTest: false,
  blending: ADDITIVE ? THREE.AdditiveBlending : THREE.NormalBlending,
  uniforms: { uScale: { value: 1 }, uFar: { value: 48 } },
  vertexShader: `
    attribute vec3 acol; attribute float aalpha; attribute float asize;
    uniform float uScale; uniform float uFar; varying vec3 vC; varying float vA;
    void main(){
      vec4 mv = modelViewMatrix * vec4(position, 1.0);
      gl_Position = projectionMatrix * mv;
      float d = -mv.z;
      gl_PointSize = max(1.25, asize * uScale / d);
      vC = acol;
      vA = aalpha * smoothstep(uFar, uFar * 0.34, d) * smoothstep(0.8, 3.0, d);
    }`,
  fragmentShader: `
    varying vec3 vC; varying float vA;
    void main(){
      vec2 q = gl_PointCoord - 0.5; float r = length(q);
      if (r > 0.5) discard;
      gl_FragColor = vec4(vC, vA * smoothstep(0.5, 0.18, r));
    }`,
});
const points = new THREE.Points(geo, mat); points.frustumCulled = false; scene3.add(points);

// Dotted orbit that always faces the camera. Radius per scene via S.ring (0 = hidden).
const RN = 540; const rgeo = new THREE.BufferGeometry(); const RP = new Float32Array(RN * 3), RC = new Float32Array(RN * 3), RA = new Float32Array(RN), RS = new Float32Array(RN);
for (let k = 0; k < RN; k++) { const a = (k / RN) * TAU; RP[k * 3] = Math.cos(a); RP[k * 3 + 1] = Math.sin(a); RC[k * 3] = C.muted[0]; RC[k * 3 + 1] = C.muted[1]; RC[k * 3 + 2] = C.muted[2]; RA[k] = k % 3 === 0 ? 0 : 0.8; RS[k] = 0.9; }
rgeo.setAttribute("position", new THREE.BufferAttribute(RP, 3)); rgeo.setAttribute("acol", new THREE.BufferAttribute(RC, 3)); rgeo.setAttribute("aalpha", new THREE.BufferAttribute(RA, 1)); rgeo.setAttribute("asize", new THREE.BufferAttribute(RS, 1));
const orbit = new THREE.Points(rgeo, mat); orbit.frustumCulled = false; scene3.add(orbit);

/* ---------- DOM ---------- */
const track = document.getElementById("track");
const railEl = document.getElementById("rail"), railFill = document.getElementById("railfill");
const hudNum = document.getElementById("hudnum"), hudLab = document.getElementById("hudlab"), countEl = document.getElementById("count");
const bar = document.querySelector(".bar"), bloom = document.querySelector(".bloom");
const idx = Object.fromEntries(scenes.map((s, k) => [s.id, k]));
const panels = [...document.querySelectorAll("#panels [data-ch]")].map((el) => {
  if (idx[el.dataset.ch] == null) console.warn(`panel data-ch="${el.dataset.ch}" matches no scene id`);
  return { el, ch: idx[el.dataset.ch], beat: el.dataset.beat != null ? +el.dataset.beat : null, on: false };
}).filter((p) => p.ch != null);

const railBtns = scenes.map((s, k) => {
  const li = document.createElement("li"); const btn = document.createElement("button");
  btn.type = "button"; btn.innerHTML = `<span>${s.title}</span>`; btn.setAttribute("aria-label", `Go to ${s.title}`);
  btn.addEventListener("click", () => goTo(stopFor(k)));
  li.appendChild(btn); railEl.appendChild(li); return btn;
});

// callouts: a ring + leader line + label pinned to a 3D anchor point
const coWrap = document.getElementById("callouts");
scenes.forEach((S) => {
  S.co = S.callouts.map((c) => {
    if (!S.b.anch[c.at]) console.warn(`scene ${S.id}: callout anchor "${c.at}" not set in build() (b.anch.${c.at} = [x,y,z])`);
    const el = document.createElement("div"); el.className = "callout " + (c.cls || "");
    const plain = (c.cls || "").includes("plain");
    el.innerHTML = plain ? `<div class="lab" style="left:0;top:0;transform:translate(-50%,-50%);text-align:center">${c.t}${c.s ? `<em>${c.s}</em>` : ""}</div>` : `<div class="ring"></div><div class="line"></div><div class="lab">${c.t}${c.s ? `<em>${c.s}</em>` : ""}</div>`;
    coWrap.appendChild(el); return { ...c, el, anchor: S.b.anch[c.at] || [0, 0, 0] };
  });
});

// headline decode: letters resolve left to right through random glyphs
const GLY = "abcdefghijklmnopqrstuvwxyz0123456789";
function scramble(el) {
  if (REDUCE) return;
  const final = el.dataset.text || (el.dataset.text = el.textContent);
  const t0 = performance.now(); const D = 900;
  const tick = (now) => {
    const p = clamp((now - t0) / D); let s = "";
    for (let j = 0; j < final.length; j++) {
      const ch = final[j]; const at = (j / final.length) * 0.65;
      if (ch === " " || p > at + 0.3) s += ch; else if (p > at) s += GLY[(Math.random() * GLY.length) | 0]; else s += " ";
    }
    el.textContent = s; if (p < 1) requestAnimationFrame(tick); else el.textContent = final;
  };
  requestAnimationFrame(tick);
}

/* ---------- scroll timeline ----------
   Scene k occupies len/100 viewport heights of scroll. Inside it, u goes 0..1:
   0..ACT   in-scene action (uh = u/ACT goes 0..1)
   ACT..HOLD scene rests, panel stays readable
   HOLD..1  morph into scene k+1 (M goes 0..1) */
let starts = [], total = 0, vh = innerHeight;
function layout() {
  vh = innerHeight; let y = 0; starts = scenes.map((s) => { const st = y; y += (s.len / 100) * vh; return st; });
  total = y; track.style.height = total + vh * 0.4 + "px";
}
// keyboard stops: one per scene, two for kind:"act" (start and end of the action), one per beat
function stops() {
  const out = [];
  scenes.forEach((S, k) => {
    const L = (S.len / 100) * vh;
    if (S.beats) S.beats.forEach((bt) => out.push(starts[k] + L * ACT * (bt.stop ?? bt.from + (bt.to - bt.from) * 0.55)));
    else if (S.kind === "act") { out.push(starts[k] + L * 0.07); out.push(starts[k] + L * ACT * 0.98); }
    else out.push(starts[k] + L * (k === 0 ? 0 : 0.3));
  });
  return out;
}
function stopFor(k) { const L = (scenes[k].len / 100) * vh; return starts[k] + L * (k === 0 ? 0 : scenes[k].kind === "act" || scenes[k].beats ? 0.07 : 0.3); }
let target = 0, cur = 0;
function goTo(y) { y = clamp(y, 0, total - 1); window.scrollTo({ top: y, behavior: "instant" }); target = y; }
addEventListener("scroll", () => { target = scrollY; }, { passive: true });
addEventListener("keydown", (e) => {
  const down = ["ArrowDown", "PageDown", " ", "ArrowRight"].includes(e.key), up = ["ArrowUp", "PageUp", "ArrowLeft"].includes(e.key);
  if (!down && !up) { if (e.key === "Home") { e.preventDefault(); goTo(0); } if (e.key === "End") { e.preventDefault(); goTo(total - 1); } return; }
  if (e.target.closest && e.target.closest("button") && e.key === " ") return;
  e.preventDefault(); const st = stops(); const ref = target;
  if (down) { const n = st.find((y) => y > ref + 4); goTo(n ?? total - 1); } else { const n = [...st].reverse().find((y) => y < ref - 4); goTo(n ?? 0); }
});

// pointer parallax
let mx = 0, my = 0, smx = 0, smy = 0;
addEventListener("pointermove", (e) => { mx = (e.clientX / innerWidth) * 2 - 1; my = (e.clientY / innerHeight) * 2 - 1; });

function resize() {
  renderer.setSize(innerWidth, innerHeight, false); camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
  mat.uniforms.uScale.value = 52 * DPR * (innerHeight / 900) * (SMALL ? 1.25 : 1);
  // portrait: the camera pulls back (see adapt), so push the fade distance back with it
  mat.uniforms.uFar.value = SMALL || innerWidth / innerHeight < 1.1 ? 48 * clamp(1.35 / (innerWidth / innerHeight), 1, 2.1) : 48;
  layout();
}
addEventListener("resize", resize); resize();

// ?at=chapter.fraction jumps to a frame (7.5 = halfway through chapter 7). ?still=1 freezes time. Used by QA.
if (params.has("at")) { const v = parseFloat(params.get("at")); const k = clamp(Math.floor(v), 0, scenes.length - 1), f = v - Math.floor(v); const y = starts[k] + (scenes[k].len / 100) * vh * f; requestAnimationFrame(() => { goTo(y); cur = y; }); }

/* ---------- per frame ---------- */
const camPos = new THREE.Vector3(), camLook = new THREE.Vector3(), tmp = new THREE.Vector3();
const clock0 = performance.now(); let last = clock0, lastCh = -1;
const freeze = params.has("still");

function sceneCam(k, uh) {
  const S = scenes[k];
  if (S.beatCams) {
    const bs = S.beats; let j = bs.findIndex((b) => uh < b.to); if (j < 0) j = bs.length - 1;
    const b = bs[j]; const f = smooth(b.from, b.from + (b.to - b.from) * 0.35, uh);
    const A = S.beatCams[Math.max(0, j - 1)], Bc = S.beatCams[j]; const g = j === 0 ? 1 : f;
    return { pos: A.pos.map((v, i) => lerp(v, Bc.pos[i], ease(g))), look: A.look.map((v, i) => lerp(v, Bc.look[i], ease(g))) };
  }
  return S.cam;
}
// narrow or portrait screens: cancel the sideways offset that makes room for the text panel, and pull back
function adapt(c) {
  const asp = innerWidth / innerHeight; const pos = c.pos.slice(), look = c.look.slice();
  if (SMALL || asp < 1.1) { look[0] *= 0.1; look[1] -= 2.2; const k = clamp(1.35 / asp, 1, 2.1); pos[0] = look[0] + (pos[0] - c.look[0]) * k; pos[1] = look[1] + (pos[1] - c.look[1]) * k; pos[2] = look[2] + (pos[2] - c.look[2]) * k; }
  return { pos, look };
}
function evalScene(S, t, uh) {
  if (!S.w) return S.b;
  if (S.dyn) S.dyn(S, t, uh, S.w);
  if (!S.spin) return S.w;
  const a = t * S.spin * (REDUCE ? 0 : 1), ca = Math.cos(a), sa = Math.sin(a), ct = Math.cos(S.tilt), st = Math.sin(S.tilt);
  const src = S.w.p, dst = S.f.p;
  for (let i = 0; i < N; i++) {
    const x = src[i * 3], y = src[i * 3 + 1], z = src[i * 3 + 2];
    const x1 = x * ca + z * sa, z1 = -x * sa + z * ca;
    dst[i * 3] = x1; dst[i * 3 + 1] = y * ct - z1 * st; dst[i * 3 + 2] = y * st + z1 * ct;
  }
  S.f.c = S.w.c; S.f.a = S.w.a; S.f.s = S.w.s; return S.f;
}
// same spin/tilt transform for a single anchor point (callouts follow the spinning scene)
function xf(S, v, t) {
  if (!S.spin) return tmp.set(v[0], v[1], v[2]);
  const a = t * S.spin * (REDUCE ? 0 : 1), ca = Math.cos(a), sa = Math.sin(a), ct = Math.cos(S.tilt), st = Math.sin(S.tilt);
  const x1 = v[0] * ca + v[2] * sa, z1 = -v[0] * sa + v[2] * ca;
  return tmp.set(x1, v[1] * ct - z1 * st, v[1] * st + z1 * ct);
}

function frameLoop(now) {
  const dt = Math.min(0.05, (now - last) / 1000); last = now;
  const t = freeze ? 3 : (now - clock0) / 1000;
  // damped scroll: the page scroll is only a target; the film glides toward it
  cur = REDUCE || freeze ? target : cur + (target - cur) * (1 - Math.exp(-dt * SCROLL_DAMP));
  if (Math.abs(target - cur) < 0.3) cur = target;

  let k = 0; while (k < scenes.length - 1 && cur >= starts[k + 1]) k++;
  const L = (scenes[k].len / 100) * vh; const u = clamp((cur - starts[k]) / L, 0, 1);
  const uh = clamp(u / ACT); const M = k < scenes.length - 1 ? clamp((u - HOLD) / (1 - HOLD)) : 0;
  const A = scenes[k], Bn = scenes[Math.min(k + 1, scenes.length - 1)];

  // particles: scene A (with its action at uh), morphing into scene B (at its start) when M > 0
  const pa = evalScene(A, t, uh);
  const pb = M > 0 ? evalScene(Bn, t, 0) : null;
  const wob = REDUCE ? 0 : WOBBLE;
  for (let i = 0; i < N; i++) {
    const i3 = i * 3; let x = pa.p[i3], y = pa.p[i3 + 1], z = pa.p[i3 + 2]; let r = pa.c[i3], g = pa.c[i3 + 1], bl = pa.c[i3 + 2], al = pa.a[i], sz = pa.s[i];
    if (pb) {
      const m = ease(clamp((M - DLY[i]) / 0.58)); const bell = Math.sin(m * Math.PI); const sw = bell * MORPH_SPREAD;
      x += (pb.p[i3] - x) * m; y += (pb.p[i3 + 1] - y) * m; z += (pb.p[i3 + 2] - z) * m;
      // coherent vortex around the vertical axis: the particles fly instead of turning into fog
      const va = bell * (MORPH_SWIRL + PH[i] * 0.5), cv = Math.cos(va), sv = Math.sin(va); const vx = x * cv + z * sv; z = -x * sv + z * cv; x = vx;
      x += SW[i3] * sw; y += SW[i3 + 1] * sw + bell * (PH[i] - 0.5) * 1.2; z += SW[i3 + 2] * sw;
      r += (pb.c[i3] - r) * m; g += (pb.c[i3 + 1] - g) * m; bl += (pb.c[i3 + 2] - bl) * m; al += (pb.a[i] - al) * m; sz += (pb.s[i] - sz) * m;
    }
    const ph = PH[i] * TAU;
    P[i3] = x + Math.sin(t * 0.7 + ph) * wob; P[i3 + 1] = y + Math.cos(t * 0.6 + ph) * wob; P[i3 + 2] = z;
    CO[i3] = r; CO[i3 + 1] = g; CO[i3 + 2] = bl; AL[i] = al; SZ[i] = sz;
  }
  geo.attributes.position.needsUpdate = true; geo.attributes.acol.needsUpdate = true; geo.attributes.aalpha.needsUpdate = true; geo.attributes.asize.needsUpdate = true;

  // camera eases with the morph, plus damped pointer parallax
  const ca = adapt(sceneCam(k, uh)); const cb = adapt(sceneCam(Math.min(k + 1, scenes.length - 1), 0)); const em = ease(M);
  smx += (mx - smx) * (1 - Math.exp(-dt * 3)); smy += (my - smy) * (1 - Math.exp(-dt * 3));
  camPos.set(lerp(ca.pos[0], cb.pos[0], em) + smx * 0.7, lerp(ca.pos[1], cb.pos[1], em) - smy * 0.45, lerp(ca.pos[2], cb.pos[2], em));
  camLook.set(lerp(ca.look[0], cb.look[0], em), lerp(ca.look[1], cb.look[1], em), lerp(ca.look[2], cb.look[2], em));
  camera.position.copy(camPos); camera.lookAt(camLook);

  const ringR = lerp(A.ring, Bn.ring, em); orbit.visible = ringR > 0.1;
  orbit.quaternion.copy(camera.quaternion); orbit.scale.setScalar(Math.max(ringR, 0.01) * (1 + Math.sin(t * 0.3) * 0.004));
  for (let j = 0; j < RN; j++) RA[j] = j % 3 === 0 ? 0 : 0.65 * clamp(ringR / 4);
  rgeo.attributes.aalpha.needsUpdate = true;

  renderer.render(scene3, camera);

  // text panels: fade + rise + unblur in, fade out just before the morph
  const beatOf = (S, uu) => (S.beats ? Math.max(0, S.beats.findIndex((b) => uu < b.to)) : 0);
  const curBeat = beatOf(A, uh);
  panels.forEach((p) => {
    const S = scenes[p.ch]; const Lp = (S.len / 100) * vh; const up = (cur - starts[p.ch]) / Lp;
    let v = (p.ch === 0 ? 1 : smooth(0.0, 0.045, up)) * (p.ch === scenes.length - 1 ? 1 : 1 - smooth(HOLD - 0.1, HOLD - 0.02, up));
    if (p.beat != null && S.beats) {
      const b = S.beats[p.beat]; const uhp = up / ACT;
      const fin = p.beat === 0 ? 1 : smooth(b.from, b.from + 0.04, uhp); const fout = p.beat === S.beats.length - 1 ? 1 : 1 - smooth(b.to - 0.04, b.to, uhp);
      v *= fin * fout;
    }
    v = clamp(v);
    if (v > 0.001) {
      p.el.classList.add("is-live"); p.el.style.opacity = v.toFixed(3);
      p.el.style.transform = `translateY(${((1 - v) * 16).toFixed(1)}px)`; p.el.style.filter = v < 0.98 ? `blur(${((1 - v) * 7).toFixed(1)}px)` : "none";
      if (!p.on && v > 0.08) { p.on = true; p.el.querySelectorAll("[data-scramble]").forEach(scramble); }
    } else if (p.el.classList.contains("is-live")) { p.el.classList.remove("is-live"); p.el.style.opacity = 0; }
    if (v < 0.02) p.on = false;
  });

  // callouts follow their panel's opacity, optionally limited to a beat or a uh window [from, to]
  const vis = (bt) => { const el = panels.find((q) => q.ch === k && (q.beat == null || q.beat === bt)); return el ? parseFloat(el.el.style.opacity || 0) : 0; };
  scenes.forEach((S, j) => S.co.forEach((c) => {
    let o = 0;
    if (j === k) {
      o = c.beat != null ? (curBeat === c.beat ? vis(c.beat) : 0) : vis(A.beats ? curBeat : null);
      if (c.from != null) o *= smooth(c.from, c.from + 0.02, uh) * (1 - smooth((c.to ?? 1.1) - 0.02, c.to ?? 1.1, uh));
    }
    if (o < 0.01) { if (c.el.style.opacity !== "0") c.el.style.opacity = "0"; return; }
    const v = xf(S, c.anchor, t).project(camera);
    if (v.z > 1) { c.el.style.opacity = "0"; return; }
    const sx = (v.x * 0.5 + 0.5) * innerWidth, sy = (-v.y * 0.5 + 0.5) * innerHeight;
    c.el.style.opacity = o.toFixed(3); c.el.style.transform = `translate(${sx.toFixed(1)}px, ${sy.toFixed(1)}px)`;
  }));

  // live DOM numbers tied to the action (counters in panels etc.)
  if (A.live && M < 0.5) A.live(uh, curBeat);

  // chrome: HUD counter, chapter count, rail, progress bar, bloom
  const hud = (M > 0.5 ? Bn : A).hud(M > 0.5 ? 0 : uh, M > 0.5 ? 0 : curBeat);
  if (hudNum.textContent !== hud[0]) hudNum.textContent = hud[0];
  if (hudLab.textContent !== hud[1]) hudLab.textContent = hud[1];
  const shown = M > 0.5 ? k + 1 : k;
  if (shown !== lastCh) {
    lastCh = shown; countEl.innerHTML = `<b>${String(shown + 1).padStart(2, "0")}</b> / ${scenes.length}`;
    railBtns.forEach((b, j) => { b.classList.toggle("on", j === shown); b.classList.toggle("seen", j < shown); b.setAttribute("aria-current", j === shown ? "step" : "false"); });
  }
  bar.style.width = (clamp(cur / (total - vh * 0.1)) * 100).toFixed(2) + "%";
  railFill.style.height = `calc(${(shown / (scenes.length - 1)) * 100}% - ${(shown / (scenes.length - 1)) * 18}px)`;
  const bl = k === 0 ? 1 - em : k === scenes.length - 2 ? em * 0.55 : k === scenes.length - 1 ? 0.55 : 0;
  bloom.style.opacity = bl.toFixed(3);

  requestAnimationFrame(frameLoop);
}
requestAnimationFrame(frameLoop);

// QA hook: scripts/perf.js reads this
window.__film = { scenes: scenes.map((s) => s.id), stops, N };
