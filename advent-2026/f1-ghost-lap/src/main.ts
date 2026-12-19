import "./style.css";
import { mountAttribution } from "@advent/attribution";
import { at, compare, distAtTime, sections, shaky, timeAt, type Driver, type SectionDiff, type Session, type SessionSummary } from "../lib/compare.js";
import { sources } from "../lib/sources.js";
import { FIT, showRace } from "./race-view.js";

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const NS = "http://www.w3.org/2000/svg";
mountAttribution($("attribution"), sources, { lang: "ja" });

let list: SessionSummary[] = [];
let S: Session;
let A: Driver, B: Driver;
let colA = "#e10600",
  colB = "#00a3ff";
let diffs: SectionDiff[] = [];
let xs: number[] = [],
  ys: number[] = [];
let T = 0,
  playing = false,
  rate = 1,
  last = 0;
let focus = -1;
let leader: Driver | null = null;
let starting = false;
let mode: "quali" | "race" = "quali";
const cache = new Map<string, Session>();

const fmtLap = (t: number) => `${Math.floor(t / 60)}:${(t % 60).toFixed(3).padStart(6, "0")}`;
const sign = (x: number, k = 3) => `${x >= 0 ? "+" : "−"}${Math.abs(x).toFixed(k)}`;
const deg = (h: number) => (h * 180) / Math.PI;

// ---- 色：同じチームの 2 人は同じ色なので、B を明るくして見分ける ----
function rgb(h: string) {
  const n = parseInt(h.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
function mix(h: string, w: number) {
  const c = rgb(h).map((v) => Math.round(v + (255 - v) * w));
  return `#${c.map((v) => v.toString(16).padStart(2, "0")).join("")}`;
}
function pickColors() {
  colA = A.color;
  colB = B.color;
  const [r1, g1, b1] = rgb(colA),
    [r2, g2, b2] = rgb(colB);
  if (Math.hypot(r1 - r2, g1 - g2, b1 - b2) < 90) colB = mix(colB, 0.55);
  document.documentElement.style.setProperty("--a", colA);
  document.documentElement.style.setProperty("--b", colB);
}

// ---- データ ----
async function loadSession(id: string): Promise<Session> {
  let s = cache.get(id);
  if (!s) {
    const r = await fetch(`/data/${id}.json`);
    if (!r.ok) throw new Error(`${id} を読めませんでした`);
    s = (await r.json()) as Session;
    cache.set(id, s);
  }
  return s;
}
function readHash() {
  const p = new URLSearchParams(location.hash.slice(1));
  return { s: p.get("s"), a: Number(p.get("a")), b: Number(p.get("b")), m: p.get("m") };
}
function writeHash() {
  history.replaceState(null, "", `#s=${S.id}&a=${A.num}&b=${B.num}${mode === "race" ? "&m=race" : ""}`);
}

async function init() {
  list = await (await fetch("/data/index.json")).json();
  const h = readHash();
  $("years").innerHTML = [...new Set(list.map((s) => s.id.slice(0, 4)))]
    .map((y) => `<button type="button" role="radio" data-year="${y}" aria-checked="false">${y}</button>`)
    .join("");
  $("years").addEventListener("click", (e) => {
    const btn = (e.target as HTMLElement).closest("button");
    if (btn) showYear(btn.dataset.year!, true);
  });
  $("sessions").addEventListener("click", (e) => {
    const btn = (e.target as HTMLElement).closest("button");
    if (btn) selectSession(btn.dataset.id!);
  });
  if (h.m === "race") mode = "race";
  await selectSession(list.find((s) => s.id === h.s)?.id ?? list[list.length - 1].id, h.a, h.b);
}

/** その年のグランプリを横 1 列に並べる。★ は有名な予選（説明つき） */
function showYear(year: string, scroll = false) {
  for (const btn of $("years").querySelectorAll<HTMLElement>("button")) btn.setAttribute("aria-checked", String(btn.dataset.year === year));
  $("sessions").innerHTML = list
    .filter((s) => s.id.startsWith(year))
    .map((s) => {
      const name = s.title.replace(" 予選", "").split(" ").slice(1).join(" ");
      return `<button type="button" role="radio" data-id="${s.id}" aria-checked="${s.id === S?.id}"${s.featured ? ' class="featured" title="注目の予選"' : ""}><span class="yr">${esc(s.date.slice(5).replace("-", "/"))}</span><b>${esc(name.replace(/GP$/, ""))}</b><span class="cc">${esc(s.circuit)}</span></button>`;
    })
    .join("");
  const cur = $("sessions").querySelector<HTMLElement>('[aria-checked="true"]') ?? (scroll ? $("sessions").querySelector<HTMLElement>("button") : null);
  if (cur) $("sessions").scrollLeft = cur.offsetLeft - $("sessions").offsetLeft - 40;
}

async function selectSession(id: string, a?: number, b?: number) {
  S = await loadSession(id);
  if ($("years").querySelector('[aria-checked="true"]')?.getAttribute("data-year") !== id.slice(0, 4)) showYear(id.slice(0, 4));
  for (const btn of $("sessions").querySelectorAll("button")) btn.setAttribute("aria-checked", String(btn.dataset.id === id));
  $("circuit-name").textContent = `${S.circuit.toUpperCase()} · 1 周 ${(S.length / 1000).toFixed(3)} km`;
  const opts = S.drivers
    .map((d, i) => `<option value="${d.num}">P${i + 1}  #${d.num} ${esc(d.code)}  ${esc(d.name)}  ${fmtLap(d.lap)}${d.q < 3 ? `（Q${d.q}）` : ""}${shaky(d) ? " ⚠" : ""}</option>`)
    .join("");
  $<HTMLSelectElement>("drv-a").innerHTML = opts;
  $<HTMLSelectElement>("drv-b").innerHTML = opts;
  A = S.drivers.find((d) => d.num === a) ?? S.drivers[0];
  B = S.drivers.find((d) => d.num === b && d !== A) ?? (S.drivers[0] === A ? S.drivers[1] : S.drivers[0]);
  const rot = (S.rotation * Math.PI) / 180;
  xs = S.xy.map(([x, y]) => x * Math.cos(rot) - y * Math.sin(rot));
  ys = S.xy.map(([x, y]) => -(x * Math.sin(rot) + y * Math.cos(rot)));
  selectDrivers();
}

function selectDrivers() {
  $<HTMLSelectElement>("drv-a").value = String(A.num);
  $<HTMLSelectElement>("drv-b").value = String(B.num);
  pickColors();
  // テレメトリの記録が乱れている周は、そのことを書いておく（公式の周回タイムは正しい）
  const bad = [A, B].filter(shaky).map((d) => d.code);
  $("session-note").textContent =
    `${S.title}：${S.note}（${S.date}）` +
    (bad.length ? `　⚠ ${bad.join("・")} のこの周はテレメトリの記録が乱れていて、コースの途中の差が 1 秒以上ずれることがあります（周回タイムの差は正しい）` : "");
  diffs = compare(S, A, B);
  focus = -1;
  T = 0;
  leader = null;
  setPlaying(false);
  writeHash();
  drawTrack();
  drawDash("a", A);
  drawDash("b", B);
  drawStrip();
  drawCharts();
  drawTable();
  $("ai-out").innerHTML = "";
  hideBanner();
  update();
  setMode(mode);
}

// ---- 予選の1周 / 決勝の全周 ----
function setMode(m: "quali" | "race") {
  mode = m;
  $("tab-quali").setAttribute("aria-selected", String(m === "quali"));
  $("tab-race").setAttribute("aria-selected", String(m === "race"));
  $("mode-quali").hidden = m !== "quali";
  $("mode-race").hidden = m !== "race";
  document.body.dataset.mode = m;
  for (const e of document.querySelectorAll<HTMLElement>("[data-mode]")) e.hidden = e.dataset.mode !== m;
  const cur = document.querySelector<HTMLElement>(`.side-tabs [aria-selected="true"]`);
  if (!cur || cur.hidden) setTab(m === "race" ? "swaps" : "howto");
  writeHash();
  if (m === "race") {
    setPlaying(false);
    showRace(S.id, A.num, B.num, colA, colB).catch((e) => ($("race-note").textContent = String(e)));
  } else drawCharts();
}
// 右側のタブ（AI の解説・区間の差・見方・入れ替わり・用語・出典）
function setTab(name: string) {
  for (const b of document.querySelectorAll<HTMLElement>(".side-tabs button")) b.setAttribute("aria-selected", String(b.dataset.tab === name));
  for (const p of document.querySelectorAll<HTMLElement>("[data-tab-panel]")) p.hidden = p.dataset.tabPanel !== name;
}
document.querySelector(".side-tabs")!.addEventListener("click", (e) => {
  const b = (e.target as HTMLElement).closest<HTMLElement>("button");
  if (b?.dataset.tab) setTab(b.dataset.tab);
});
$("tab-quali").addEventListener("click", () => setMode("quali"));
$("tab-race").addEventListener("click", () => setMode("race"));

for (const k of ["a", "b"] as const) {
  $<HTMLSelectElement>(`drv-${k}`).addEventListener("change", (e) => {
    const d = S.drivers.find((x) => x.num === Number((e.target as HTMLSelectElement).value))!;
    if (k === "a") {
      if (d === B) B = A;
      A = d;
    } else {
      if (d === A) A = B;
      B = d;
    }
    selectDrivers();
  });
}

// ---- 幾何 ----
const clampS = (s: number) => Math.max(0, Math.min(S.length, s));
const P = (s: number): [number, number] => [at(xs, S.step, clampS(s)), at(ys, S.step, clampS(s))];
/** 進む向き（ラジアン、SVG の座標）。前後 15 m で求める */
function heading(s: number) {
  const [x0, y0] = P(s - 15),
    [x1, y1] = P(s + 15);
  return Math.atan2(y1 - y0, x1 - x0);
}
/** 進む向きの左右に off m ずらした位置（2 台が重ならないように） */
function placed(s: number, off: number): [number, number, number] {
  const [x, y] = P(s);
  const h = heading(s);
  return [x - Math.sin(h) * off, y + Math.cos(h) * off, h];
}
function pathFor(s0: number, s1: number) {
  const a = clampS(s0),
    b = clampS(s1);
  const pts: string[] = [];
  for (let s = a; s < b; s += S.step) pts.push(P(s).map((v) => v.toFixed(1)).join(","));
  pts.push(P(b).map((v) => v.toFixed(1)).join(","));
  return `M${pts.join("L")}`;
}
function el<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number>, parent?: Element) {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  parent?.appendChild(e);
  return e;
}

// 車（上から見た一般的なオープンホイールの形）。+x が前、長さ 5.6・幅 2.0（m）
const CAR = `
<rect class="tyre" x="1.15" y="-1.02" width="0.75" height="0.36" rx="0.1"/><rect class="tyre" x="1.15" y="0.66" width="0.75" height="0.36" rx="0.1"/>
<rect class="tyre" x="-2.05" y="-1.05" width="0.85" height="0.42" rx="0.1"/><rect class="tyre" x="-2.05" y="0.63" width="0.85" height="0.42" rx="0.1"/>
<rect class="wing" x="2.45" y="-0.95" width="0.38" height="1.9" rx="0.06"/>
<rect class="wing" x="-2.8" y="-0.75" width="0.42" height="1.5" rx="0.06"/>
<path class="body" d="M2.7 0 L1.6 -0.2 L0.6 -0.32 L0.1 -0.72 L-1.3 -0.72 L-1.9 -0.38 L-2.45 -0.2 L-2.45 0.2 L-1.9 0.38 L-1.3 0.72 L0.1 0.72 L0.6 0.32 L1.6 0.2 Z"/>
<ellipse class="cockpit" cx="-0.1" cy="0" rx="0.45" ry="0.22"/>
<path class="halo" d="M0.45 0 Q0.2 -0.32 -0.45 -0.3 M0.45 0 Q0.2 0.32 -0.45 0.3" fill="none"/>`;

interface CarEl {
  g: SVGGElement;
  label: SVGTextElement | null;
}
function car(parent: Element, cls: string, label: string, scale: number): CarEl {
  const g = el("g", { class: `car ${cls}` }, parent);
  const body = el("g", { class: "car-body" }, g);
  el("g", { transform: `scale(${scale})` }, body).innerHTML = CAR;
  let t: SVGTextElement | null = null;
  if (label) {
    t = el("text", { class: "car-label", "font-size": scale * 2.4 }, g);
    t.textContent = label;
  }
  return { g, label: t };
}
function placeCar(c: CarEl, x: number, y: number, h: number, labelOff: number) {
  c.g.setAttribute("transform", `translate(${x},${y})`);
  (c.g.firstChild as SVGGElement).setAttribute("transform", `rotate(${deg(h)})`);
  c.label?.setAttribute("y", String(-labelOff));
}

// ---- コース図 ----
let carA: CarEl, carB: CarEl, trailA: SVGPathElement, trailB: SVGPathElement, focusPath: SVGPathElement;
let mapK = 1;

function drawTrack() {
  const svg = $("track") as unknown as SVGSVGElement;
  svg.innerHTML = "";
  const minX = Math.min(...xs),
    maxX = Math.max(...xs),
    minY = Math.min(...ys),
    maxY = Math.max(...ys);
  const pad = Math.max(maxX - minX, maxY - minY) * 0.07;
  const k = Math.max(maxX - minX, maxY - minY) / 600;
  const vb = layoutTower([minX - pad, minY - pad, maxX - minX + 2 * pad, maxY - minY + 2 * pad], 14 * k);
  svg.setAttribute("viewBox", vb.join(" "));
  mapK = k;
  const full = pathFor(0, S.length);
  el("path", { d: full, class: "edge", "stroke-width": 20 * k }, svg);
  el("path", { d: full, class: "asphalt", "stroke-width": 16 * k }, svg);
  // 区間：速かった方の色（中継のミニセクターのように）
  diffs.forEach((d, i) => {
    const p = el(
      "path",
      { d: pathFor(d.section.start, d.section.end), class: "sec", stroke: Math.abs(d.dt) < 0.005 ? "#5b6070" : d.dt > 0 ? colA : colB, "stroke-width": 4 * k, "data-i": i },
      svg,
    );
    p.addEventListener("click", () => seekSection(i));
  });
  focusPath = el("path", { d: "", class: "focus", "stroke-width": 22 * k }, svg);
  // セクターの境目
  S.sectors.forEach((s, i) => {
    const [x, y, h] = placed(s, 0);
    const n = h + Math.PI / 2;
    el("line", { x1: x - Math.cos(n) * 13 * k, y1: y - Math.sin(n) * 13 * k, x2: x + Math.cos(n) * 13 * k, y2: y + Math.sin(n) * 13 * k, class: "sector-line", "stroke-width": 2.5 * k }, svg);
    const t = el("text", { x: x + Math.cos(n) * 24 * k, y: y + Math.sin(n) * 24 * k + 4 * k, class: "sector-label", "font-size": 11 * k }, svg);
    t.textContent = `S${i + 2}`;
  });
  // スタート・ゴール（市松模様）
  const [x0, y0, h0] = placed(0, 0);
  const g = el("g", { transform: `translate(${x0},${y0}) rotate(${deg(h0)})` }, svg);
  for (let i = 0; i < 6; i++) for (let j = 0; j < 2; j++) el("rect", { x: (j - 1) * 3 * k, y: (i - 3) * 3 * k, width: 3 * k, height: 3 * k, fill: (i + j) % 2 ? "#fff" : "#111" }, g);
  // コーナー番号：コースの外側に
  const cx = (minX + maxX) / 2,
    cy = (minY + maxY) / 2;
  for (const c of S.corners) {
    const [px, py] = P(c.s);
    const h = heading(c.s);
    let nx = -Math.sin(h),
      ny = Math.cos(h);
    if ((px - cx) * nx + (py - cy) * ny < 0) {
      nx = -nx;
      ny = -ny;
    }
    const t = el("text", { x: px + nx * 24 * k, y: py + ny * 24 * k + 4 * k, class: "corner-no", "font-size": 10.5 * k }, svg);
    t.textContent = `${c.n}${c.letter}`;
  }
  trailB = el("path", { class: "trail b", "stroke-width": 5 * k, d: "" }, svg);
  trailA = el("path", { class: "trail a", "stroke-width": 5 * k, d: "" }, svg);
  carB = car(svg, "b", B.code, 5.5 * k);
  carA = car(svg, "a", A.code, 5.5 * k);
}

// タイミングはコース図に重ねる。四隅のどこかでコースの線にかからなければそこへ。
// かかるときは、コース図の上か左に余白を足して（縮みが小さい方）、その余白に置く
function layoutTower(box: [number, number, number, number], margin: number): [number, number, number, number] {
  const tower = $("tower");
  const r = $("track").getBoundingClientRect();
  if (!r.width || !r.height || getComputedStyle(tower).position !== "absolute") {
    tower.className = "tower";
    return box;
  }
  const TW = Math.min(300, r.width - 8) + 8,
    TH = Math.max(88, tower.offsetHeight) + 8; // 行がまだ空のときも 2 行ぶんの高さで考える
  const scale = ([, , w, h]: number[]) => Math.min(r.width / w, r.height / h);
  // 隅の四角（コース図の座標）に入る点の数
  const hits = (b: number[], c: string) => {
    const k = scale(b);
    const W = r.width / k,
      H = r.height / k;
    const ox = b[0] - (W - b[2]) / 2,
      oy = b[1] - (H - b[3]) / 2;
    const tw = TW / k + margin,
      th = TH / k + margin;
    const x0 = c[1] === "l" ? ox : ox + W - tw,
      y0 = c[0] === "t" ? oy : oy + H - th;
    let n = 0;
    for (let i = 0; i < xs.length; i++) if (xs[i] >= x0 && xs[i] <= x0 + tw && ys[i] >= y0 && ys[i] <= y0 + th) n++;
    return n;
  };
  // 余白を足すとコース図が小さくなるので、隅が少しだけ（10 m ごとの点が数個）コースにかかるのは許す
  const options: { b: [number, number, number, number]; c: string; n: number }[] = [];
  for (const c of ["tl", "tr", "bl", "br"]) options.push({ b: box, c, n: hits(box, c) });
  // 上に余白：e = TH / k(e) をくり返して解く
  let e = 0;
  for (let i = 0; i < 6; i++) e = TH / scale([box[0], box[1] - e, box[2], box[3] + e]) + margin;
  options.push({ b: [box[0], box[1] - e, box[2], box[3] + e], c: "tl", n: 0 });
  let f = 0;
  for (let i = 0; i < 6; i++) f = TW / scale([box[0] - f, box[1], box[2] + f, box[3]]) + margin;
  options.push({ b: [box[0] - f, box[1], box[2] + f, box[3]], c: "tl", n: 0 });
  const score = (o: (typeof options)[number]) => scale(o.b) / (1 + o.n / 6);
  const best = options.reduce((x, y) => (score(y) > score(x) + 1e-12 ? y : x));
  tower.className = `tower ${best.c}`;
  return best.b;
}

// ---- 速度計 ----
const VMAX = 360;
const ARC0 = -225,
  ARC1 = 45; // 左下から右下へ 270 度
function polar(r: number, d: number) {
  const a = (d * Math.PI) / 180;
  return [Math.cos(a) * r, Math.sin(a) * r];
}
function arc(r: number, d0: number, d1: number) {
  const [x0, y0] = polar(r, d0),
    [x1, y1] = polar(r, d1);
  return `M${x0.toFixed(2)},${y0.toFixed(2)} A${r},${r} 0 ${d1 - d0 > 180 ? 1 : 0} 1 ${x1.toFixed(2)},${y1.toFixed(2)}`;
}
function drawDash(k: "a" | "b", d: Driver) {
  const box = $(`dash-${k}`);
  let ticks = "";
  for (let v = 0; v <= VMAX; v += 20) {
    const a = ARC0 + ((ARC1 - ARC0) * v) / VMAX;
    const major = v % 100 === 0;
    const [x0, y0] = polar(major ? 74 : 79, a),
      [x1, y1] = polar(85, a);
    ticks += `<line x1="${x0.toFixed(2)}" y1="${y0.toFixed(2)}" x2="${x1.toFixed(2)}" y2="${y1.toFixed(2)}" class="${major ? "tk major" : "tk"}"/>`;
    if (major) {
      const [tx, ty] = polar(61, a);
      ticks += `<text x="${tx.toFixed(1)}" y="${(ty + 4).toFixed(1)}" class="tk-label">${v}</text>`;
    }
  }
  const leds = Array.from({ length: 15 }, (_, i) => `<i class="led ${i < 5 ? "g" : i < 10 ? "r" : "p"}"></i>`).join("");
  box.innerHTML = `
  <div class="dash-head"><span class="num">${d.num}</span><span class="code">${esc(d.code)}</span><span class="team">${esc(d.team)}</span></div>
  <div class="leds" aria-hidden="true">${leds}</div>
  <div class="gauge-row">
    <div class="pedal brake"><div class="tube"><i></i></div><span>ブレーキ</span></div>
    <svg class="gauge" viewBox="-100 -96 200 170" role="img" aria-label="${esc(d.code)} の速度計">
      <path d="${arc(85, ARC0, ARC1)}" class="g-track"/>
      <path d="${arc(85, ARC0, ARC0 + 0.01)}" class="g-fill"/>
      <path d="${arc(85, ARC0 + ((ARC1 - ARC0) * 300) / VMAX, ARC1)}" class="g-red"/>
      ${ticks}
      <g class="needle"><path d="M-2.6,6 L0,-82 L2.6,6 Z"/><circle r="6.5"/></g>
      <text y="-14" class="g-gear">N</text><text y="-40" class="g-unit">ギア</text>
      <text y="40" class="g-speed">0</text>
      <text y="55" class="g-unit">km/h</text>
    </svg>
    <div class="pedal thr"><div class="tube"><i></i></div><span>アクセル</span></div>
  </div>
  <div class="dash-foot"><span class="rpm">エンジン回転 <b>0</b> rpm</span><span class="drs">DRS</span></div>`;
}
function updateDash(k: "a" | "b", d: Driver, s: number, done: boolean) {
  const box = $(`dash-${k}`);
  const i = Math.min(d.gear.length - 1, Math.round(s / S.step));
  const v = done ? 0 : at(d.v, S.step, s),
    thr = done ? 0 : at(d.thr, S.step, s),
    brk = done ? 0 : d.brk[i],
    gear = done ? 0 : d.gear[i],
    rpm = done ? 0 : at(d.rpm, S.step, s),
    drs = done ? 0 : d.drs[i];
  const a = ARC0 + ((ARC1 - ARC0) * Math.min(v, VMAX)) / VMAX;
  box.querySelector(".needle")!.setAttribute("transform", `rotate(${a + 90})`);
  box.querySelector(".g-fill")!.setAttribute("d", arc(85, ARC0, Math.max(ARC0 + 0.01, a)));
  box.querySelector(".g-speed")!.textContent = String(Math.round(v));
  box.querySelector(".g-gear")!.textContent = gear ? String(gear) : "N";
  (box.querySelector(".thr i") as HTMLElement).style.height = `${thr}%`;
  (box.querySelector(".brake i") as HTMLElement).style.height = `${brk ? 100 : 0}%`;
  box.querySelector(".rpm b")!.textContent = (Math.round(rpm / 10) * 10).toLocaleString("en-US");
  box.querySelector(".drs")!.classList.toggle("on", !!drs);
  // シフトライト：10,500〜12,000 rpm で 15 個
  const n = Math.max(0, Math.min(15, Math.round(((rpm - 10500) / 1500) * 15)));
  box.querySelectorAll(".led").forEach((l, j) => l.classList.toggle("on", j < n));
}

// ---- 1 周の帯 ----
function drawStrip() {
  const ticks = S.corners.map((c) => `<span class="ct" style="left:${(c.s / S.length) * 100}%">${c.n}${c.letter}</span>`).join("");
  const secs = S.sectors.map((s) => `<span class="sl" style="left:${(s / S.length) * 100}%"></span>`).join("");
  $("strip").innerHTML = `<div class="bar">${secs}<i class="fill b"></i><i class="fill a"></i><i class="mk b"></i><i class="mk a"></i></div><div class="ticks">${ticks}</div>`;
}

// ---- 再生 ----
const endT = () => Math.max(A.lap, B.lap) + 0.6;
function setPlaying(p: boolean) {
  playing = p;
  const label = p ? "PAUSE" : T > 0 && T < endT() ? "RESUME" : T >= endT() ? "REPLAY" : "START";
  $("play").textContent = label;
  $("play").classList.toggle("on", p);
  if (p) {
    last = performance.now();
    requestAnimationFrame(tick);
  }
}
function tick(now: number) {
  if (!playing) return;
  T += ((now - last) / 1000) * rate;
  last = now;
  if (T >= endT()) {
    T = endT();
    update();
    setPlaying(false);
    return;
  }
  update();
  requestAnimationFrame(tick);
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
// スタートの 5 つの赤いランプ
async function lightsOut() {
  starting = true;
  const box = $("lights");
  const ls = [...box.querySelectorAll("i")];
  ls.forEach((l) => l.classList.remove("on"));
  box.hidden = false;
  for (const l of ls) {
    await sleep(420);
    l.classList.add("on");
  }
  await sleep(500 + Math.random() * 600);
  ls.forEach((l) => l.classList.remove("on"));
  await sleep(200);
  box.hidden = true;
  starting = false;
}
$("play").addEventListener("click", async () => {
  if (starting) return;
  if (playing) return setPlaying(false);
  if (T >= endT()) T = 0;
  if (T === 0) {
    hideBanner();
    leader = null;
    update();
    await lightsOut();
  }
  setPlaying(true);
});
$<HTMLInputElement>("seek").addEventListener("input", (e) => {
  T = (Number((e.target as HTMLInputElement).value) / 1000) * endT();
  hideBanner();
  leader = null;
  update();
  if (!playing) setPlaying(false);
});
for (const b of document.querySelectorAll<HTMLButtonElement>(".speeds button"))
  b.addEventListener("click", () => {
    rate = Number(b.dataset.rate);
    for (const x of document.querySelectorAll(".speeds button")) x.classList.toggle("on", x === b);
  });

function seekDistance(s: number) {
  T = Math.max(0, timeAt(S, A, s) - 0.5);
  leader = null;
  hideBanner();
  update();
  if (!playing) setPlaying(false);
}
function seekSection(i: number) {
  focus = i;
  seekDistance(Math.max(0, diffs[i].section.start));
  for (const tr of document.querySelectorAll("#sections tbody tr")) tr.classList.toggle("on", Number((tr as HTMLElement).dataset.i) === i);
}

// ---- バナー（抜いた・ゴール）----
let bannerTimer = 0;
function banner(html: string, cls: string, ms = 0) {
  const b = $("banner");
  b.className = `banner ${cls}`;
  b.innerHTML = html;
  b.hidden = false;
  clearTimeout(bannerTimer);
  if (ms) bannerTimer = window.setTimeout(hideBanner, ms);
}
function hideBanner() {
  clearTimeout(bannerTimer);
  $("banner").hidden = true;
}

// ---- タイミング ----
function sectorTimes(d: Driver): number[] {
  // 公式のセクタータイムがあればそれ、なければ距離の表から
  if (d.sec.every((x) => x != null)) return d.sec as number[];
  const b = [0, ...S.sectors, S.length].map((s) => timeAt(S, d, s));
  return [b[1] - b[0], b[2] - b[1], b[3] - b[2]];
}
function towerRow(pos: number, d: Driver, k: "a" | "b", other: Driver, interval: string) {
  const mine = sectorTimes(d),
    theirs = sectorTimes(other);
  let acc = 0;
  const boxes = mine
    .map((x, i) => {
      acc += x;
      const done = T >= acc;
      const cls = !done ? "" : x <= theirs[i] + 0.0005 ? "purple" : "yellow";
      return `<span class="sec ${cls}"><small>S${i + 1}</small>${done ? x.toFixed(3) : "—"}</span>`;
    })
    .join("");
  return `<div class="row ${k}${T >= d.lap ? " done" : ""}">
    <span class="pos">${pos}</span><span class="bar"></span><span class="num">${d.num}</span><span class="code">${esc(d.code)}</span>
    <span class="time mono">${fmtLap(Math.min(T, d.lap))}</span><span class="int mono">${interval}</span>
    <div class="secs">${boxes}</div></div>`;
}

function update() {
  const doneA = T >= A.lap,
    doneB = T >= B.lap;
  const sA = distAtTime(S, A, T),
    sB = distAtTime(S, B, T);
  // 2 台が近いときは左右に並べる（走行ラインではない）
  const near = Math.abs(sA - sB) < 60;
  const pa = placed(sA, near ? -4 * mapK : 0),
    pb = placed(sB, near ? 4 * mapK : 0);
  placeCar(carA, pa[0], pa[1], pa[2], 12 * mapK);
  placeCar(carB, pb[0], pb[1], pb[2], near ? -20 * mapK : 12 * mapK);
  trailA.setAttribute("d", T > 0 && !doneA ? pathFor(sA - 180, sA) : "");
  trailB.setAttribute("d", T > 0 && !doneB ? pathFor(sB - 180, sB) : "");
  focusPath.setAttribute("d", focus >= 0 ? pathFor(diffs[focus].section.start, diffs[focus].section.end) : "");

  // 差：後ろの車がいる場所を、前の車が何秒前に通ったか
  const both = doneA && doneB;
  const ahead = both ? (A.lap <= B.lap ? A : B) : sA >= sB ? A : B;
  const behind = ahead === A ? B : A;
  const sBehind = ahead === A ? sB : sA;
  const gapT = both ? Math.abs(A.lap - B.lap) : Math.max(0, T - timeAt(S, ahead, sBehind));
  const gapM = Math.abs(sA - sB);
  const interval = T === 0 ? "—" : `+${gapT.toFixed(3)}`;
  $("tower-rows").innerHTML = towerRow(1, ahead, ahead === A ? "a" : "b", behind, "LEADER") + towerRow(2, behind, behind === A ? "a" : "b", ahead, interval);
  $("lap-clock").textContent = fmtLap(Math.min(T, Math.max(A.lap, B.lap)));

  if (!both) {
    // 抜いた（3 m 以上前に出たら）
    if (T > 0.3 && gapM > 3) {
      if (leader && leader !== ahead && playing) banner(`<small>POSITION CHANGE</small><b style="--c:${ahead === A ? colA : colB}">${esc(ahead.code)}</b><span>が前に出ました</span>`, "overtake", 1800);
      leader = ahead;
    }
  } else {
    const w = A.lap <= B.lap ? A : B,
      l = w === A ? B : A;
    const d = l.lap - w.lap;
    banner(
      d < 0.0005
        ? `<small>CHEQUERED FLAG</small><b>DEAD HEAT</b><span>同タイム ${fmtLap(w.lap)}</span>`
        : `<small>CHEQUERED FLAG</small><b style="--c:${w === A ? colA : colB}">${esc(w.code)}</b><span>${fmtLap(w.lap)}　${esc(l.code)} に ${d.toFixed(3)} 秒差</span>`,
      "finish",
    );
  }

  updateDash("a", A, sA, doneA);
  updateDash("b", B, sB, doneB);
  const strip = $("strip");
  for (const [k, s] of [["a", sA], ["b", sB]] as const) {
    (strip.querySelector(`.mk.${k}`) as HTMLElement).style.left = `${(s / S.length) * 100}%`;
    (strip.querySelector(`.fill.${k}`) as HTMLElement).style.width = `${(s / S.length) * 100}%`;
  }
  $<HTMLInputElement>("seek").value = String(Math.round((T / endT()) * 1000));
  for (const c of document.querySelectorAll<SVGLineElement>(".cursor")) {
    const x = Number(c.dataset.x0) + (sA / S.length) * Number(c.dataset.w);
    c.setAttribute("x1", String(x));
    c.setAttribute("x2", String(x));
  }
}

// ---- テレメトリのグラフ（距離が横軸）----
function drawCharts() {
  const box = $("charts");
  const W = Math.max(320, box.clientWidth),
    L = 46,
    R = 10;
  const w = W - L - R;
  const X = (s: number) => L + (s / S.length) * w;
  const sAt = (i: number) => Math.min(i * S.step, S.length);
  $("legend").innerHTML = `<span><i class="sw a"></i>${esc(A.code)}</span><span><i class="sw b"></i>${esc(B.code)}</span>`;

  const chart = (
    H: number,
    top: number,
    bottom: number,
    lines: { vals: number[]; cls: string; step?: boolean }[],
    ticks: number[],
    fmt: (v: number) => string,
    title: string,
    opt: { zero?: boolean; labels?: boolean } = {},
  ) => {
    const bottomY = H - (opt.labels ? 20 : 6);
    const Y = (v: number) => 8 + ((top - v) / (top - bottom)) * (bottomY - 8);
    const [name, ...how] = title.split("｜");
    let g = `<p class="chart-cap" title="${esc(how.join(""))}"><b>${esc(name)}</b>${how.length ? `<span>${esc(how.join(""))}</span>` : ""}</p><svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" class="chart" role="img" aria-label="${esc(name)}">`;
    for (const s of S.sectors) g += `<line x1="${X(s)}" x2="${X(s)}" y1="8" y2="${bottomY}" class="secline"/>`;
    // 低いグラフでは目盛りの数字が重なるので間引く（0 は残す）
    const gapPx = ticks.length > 1 ? Math.abs(Y(ticks[1]) - Y(ticks[0])) : 99;
    const every = Math.ceil(13 / gapPx);
    ticks = ticks.filter((t, i) => t === 0 || i % every === 0 || (opt.zero && Math.abs(t) === Math.max(...ticks.map(Math.abs))));
    for (const t of ticks) g += `<line x1="${L}" x2="${W - R}" y1="${Y(t)}" y2="${Y(t)}" class="${opt.zero && t === 0 ? "zero" : "grid"}"/><text x="${L - 6}" y="${Y(t) + 4}" class="ytick">${fmt(t)}</text>`;
    if (opt.labels) for (const c of S.corners) g += `<text x="${X(c.s)}" y="${H - 5}" class="ctick">${c.n}${c.letter}</text>`;
    for (const ln of lines) {
      let pts = "";
      ln.vals.forEach((v, i) => {
        const x = X(sAt(i)).toFixed(1);
        if (ln.step && i > 0) pts += `${x},${Y(ln.vals[i - 1]).toFixed(1)} `;
        pts += `${x},${Y(v).toFixed(1)} `;
      });
      g += `<polyline points="${pts}" class="ln ${ln.cls}"/>`;
    }
    g += `<line class="cursor" data-x0="${L}" data-w="${w}" x1="${L}" x2="${L}" y1="8" y2="${bottomY}"/>`;
    g += `<line class="hover" x1="0" x2="0" y1="8" y2="${bottomY}" visibility="hidden"/>`;
    return g + `</svg>`;
  };
  const vmax = Math.ceil(Math.max(...A.v, ...B.v) / 50) * 50;
  const delta = A.t.map((ta, i) => B.t[i] - ta);
  const dmax = Math.max(0.1, ...delta.map(Math.abs));
  const st = dmax > 0.6 ? 0.5 : dmax > 0.3 ? 0.2 : 0.1;
  const top = Math.ceil(dmax / st) * st;
  const dt: number[] = [];
  for (let v = -top; v <= top + 1e-9; v += st) dt.push(Math.round(v * 10) / 10);
  // 1 画面のレイアウトでは、速度とタイム差のグラフを枠の高さに合わせる（残りのグラフは枠の中でスクロール）
  let hSpeed = 190,
    hDelta = 130;
  if (matchMedia(FIT).matches) {
    const avail = box.clientHeight - 2 * 30;
    if (avail > 70) {
      hSpeed = Math.round(avail * 0.58);
      hDelta = avail - hSpeed;
    }
  }
  box.innerHTML =
    chart(hSpeed, vmax, 50, [{ vals: B.v, cls: "b" }, { vals: A.v, cls: "a" }], [100, 200, 300].filter((v) => v <= vmax), String, "速度（km/h）｜谷になっているところがコーナーです。谷が浅い人ほど、コーナーを速いまま抜けています") +
    chart(hDelta, top, -top, [{ vals: delta, cls: "d" }], dt, (v) => (v > 0 ? `+${v}` : String(v)), `タイム差（秒）｜真ん中の線より上なら ${A.code} が前、下なら ${B.code} が前。線が上がる区間で ${A.code} が、下がる区間で ${B.code} がタイムを稼いでいます`, { zero: true }) +
    chart(90, 100, 0, [{ vals: B.thr, cls: "b" }, { vals: A.thr, cls: "a" }], [0, 100], String, "アクセル（%）｜100 が全開。コーナーの出口で早く 100 に戻す人ほど、次の直線が速くなります") +
    chart(70, 1, 0, [{ vals: A.brk.map((x) => x * 0.4 + 0.55), cls: "a", step: true }, { vals: B.brk.map((x) => x * 0.4 + 0.05), cls: "b", step: true }], [], String, `ブレーキ｜線が持ち上がっている間、ブレーキを踏んでいます（上が ${A.code}、下が ${B.code}）。右にずれている方が、奥まで踏まずに我慢しています`) +
    chart(110, 8, 1, [{ vals: B.gear, cls: "b", step: true }, { vals: A.gear, cls: "a", step: true }], [2, 4, 6, 8], String, "ギア（1〜8 速）｜低いギアまで落とすところほど、きつい（遅い）コーナーです", { labels: true }) +
    `<div class="tip" hidden></div>`;
  const tip = box.querySelector<HTMLElement>(".tip")!;
  for (const svg of box.querySelectorAll<SVGSVGElement>("svg")) {
    const sFromEvent = (e: MouseEvent) => {
      const r = svg.getBoundingClientRect();
      const x = ((e.clientX - r.left) / r.width) * W;
      return Math.max(0, Math.min(S.length, ((x - L) / w) * S.length));
    };
    svg.addEventListener("pointermove", (e) => {
      const s = sFromEvent(e);
      for (const h of box.querySelectorAll<SVGLineElement>(".hover")) {
        h.setAttribute("x1", String(X(s)));
        h.setAttribute("x2", String(X(s)));
        h.setAttribute("visibility", "visible");
      }
      const sec = diffs.find((d) => s >= d.section.start && s < d.section.end);
      tip.hidden = false;
      tip.innerHTML = `<b>${Math.round(s)} m</b>${sec ? ` · ${esc(sec.section.label)}` : ""}<br><span class="sw a"></span>${esc(A.code)} ${Math.round(at(A.v, S.step, s))} km/h<br><span class="sw b"></span>${esc(B.code)} ${Math.round(at(B.v, S.step, s))} km/h<br>DELTA ${sign(timeAt(S, B, s) - timeAt(S, A, s))} s`;
      const br = box.getBoundingClientRect();
      tip.style.left = `${Math.min(br.width - 180, Math.max(0, e.clientX - br.left + 12))}px`;
      tip.style.top = `${e.clientY - br.top + 12}px`;
    });
    svg.addEventListener("pointerleave", () => {
      tip.hidden = true;
      for (const h of box.querySelectorAll(".hover")) h.setAttribute("visibility", "hidden");
    });
    svg.addEventListener("click", (e) => seekDistance(sFromEvent(e)));
  }
}
// コース図の大きさが変わったら（グラフを描いたあとの並び直しも含む）、タイミングの置き場所を決め直す
let mapW = 0,
  mapH = 0,
  rt = 0;
new ResizeObserver(([e]) => {
  const { width, height } = e.contentRect;
  if (!S || (Math.abs(width - mapW) < 2 && Math.abs(height - mapH) < 2)) return;
  mapW = width;
  mapH = height;
  clearTimeout(rt);
  rt = window.setTimeout(() => {
    drawTrack();
    update();
  }, 60);
}).observe(document.querySelector(".map-wrap")!);

let rz = 0;
addEventListener("resize", () => {
  clearTimeout(rz);
  rz = window.setTimeout(() => {
    if (!S) return;
    drawCharts();
    update();
  }, 150);
});

// ---- 区間の表 ----
function drawTable() {
  const rows = diffs
    .map((d, i) => {
      const fast = Math.abs(d.dt) < 0.005 ? null : d.dt > 0 ? A : B;
      const brake =
        d.brakeLater == null
          ? d.brakeA || d.brakeB
            ? `${esc((d.brakeA ? A : B).code)} だけ`
            : "—"
          : d.brakeSure
            ? `${esc((d.brakeLater > 0 ? B : A).code)} が ${Math.round(Math.abs(d.brakeLater))} m 奥`
            : "差なし";
      return `<tr data-i="${i}"><th scope="row">${esc(d.section.label)}</th><td>${fast ? `<span class="sw ${fast === A ? "a" : "b"}"></span>${esc(fast.code)}` : "互角"}</td><td class="num">${Math.abs(d.dt).toFixed(3)}</td><td class="num">${sign(d.gapAfter)}</td><td>${brake}</td><td class="num">${Math.round(d.minA)} / ${Math.round(d.minB)}</td></tr>`;
    })
    .join("");
  $("sections").innerHTML = `<thead><tr><th>区間</th><th>速かった方</th><th>稼いだ秒</th><th>区間の終わりの差<br><small>${esc(B.code)} − ${esc(A.code)}</small></th><th>ブレーキの踏み始め</th><th>最低速度<br><small>${esc(A.code)} / ${esc(B.code)} km/h</small></th></tr></thead><tbody>${rows}</tbody>`;
}
$("sections").addEventListener("click", (e) => {
  const tr = (e.target as HTMLElement).closest("tbody tr") as HTMLElement | null;
  if (tr) {
    seekSection(Number(tr.dataset.i));
    $("track").scrollIntoView({ behavior: "smooth", block: "center" });
  }
});

// ---- AI の解説 ----
$("ask").addEventListener("click", async () => {
  const out = $("ai-out");
  const btn = $<HTMLButtonElement>("ask");
  btn.disabled = true;
  out.innerHTML = `<p class="wait">テレメトリの数字から解説を書いています…（20 秒ほど）</p>`;
  try {
    const res = await fetch("/api/explain", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ session: S.id, a: A.num, b: B.num }) });
    const text = await res.text();
    let j: { headline?: string; points?: { corner: number; gainer: string; text: string }[]; dropped?: unknown[]; error?: string };
    try {
      j = JSON.parse(text);
    } catch {
      throw new Error(res.status === 504 ? "解説を作るのに時間がかかりすぎました。少し待ってから、もう一度押してください" : `解説を作れませんでした（${res.status}）`);
    }
    if (!res.ok) throw new Error(j.error ?? `解説を作れませんでした（${res.status}）`);
    const secs = sections(S);
    const items = (j.points ?? [])
      .map((p) => {
        const i = secs.findIndex((s) => s.turns.includes(p.corner));
        const who = p.gainer === A.code ? "a" : p.gainer === B.code ? "b" : "";
        return `<li><button type="button" class="pt ${who}" data-i="${i}"><span class="lbl">${i >= 0 ? esc(secs[i].label) : ""}</span>${esc(p.text)}</button></li>`;
      })
      .join("");
    const dropped = j.dropped?.length ? `<p class="note">数字が計算値と合わなかった ${j.dropped.length} 件は出していません。</p>` : "";
    out.innerHTML = `${j.headline ? `<p class="headline">${esc(j.headline)}</p>` : ""}<ol class="points">${items}</ol>${dropped}`;
    out.querySelector(".points")?.addEventListener("click", (e) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>(".pt");
      if (b && Number(b.dataset.i) >= 0) {
        seekSection(Number(b.dataset.i));
        $("track").scrollIntoView({ behavior: "smooth", block: "center" });
      }
    });
  } catch (e) {
    out.innerHTML = `<p class="err">${esc((e as Error).message)}</p>`;
  } finally {
    btn.disabled = false;
  }
});

init().catch((e) => {
  $("tower-rows").innerHTML = `<p class="err">${esc(String(e))}</p>`;
});
