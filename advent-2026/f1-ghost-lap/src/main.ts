import "./style.css";
import { mountAttribution } from "@advent/attribution";
import { at, compare, distAtTime, sections, timeAt, type Driver, type SectionDiff, type Session, type SessionSummary } from "../lib/compare.js";
import { sources } from "../lib/sources.js";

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
const cache = new Map<string, Session>();

const fmtLap = (t: number) => `${Math.floor(t / 60)}:${(t % 60).toFixed(3).padStart(6, "0")}`;
const sign = (x: number, k = 3) => `${x >= 0 ? "+" : "−"}${Math.abs(x).toFixed(k)}`;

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

// ---- データの読み込み ----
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
  return { s: p.get("s"), a: Number(p.get("a")), b: Number(p.get("b")) };
}
function writeHash() {
  history.replaceState(null, "", `#s=${S.id}&a=${A.num}&b=${B.num}`);
}

async function init() {
  list = await (await fetch("/data/index.json")).json();
  const h = readHash();
  $("sessions").innerHTML = list
    .map(
      (s) =>
        `<button type="button" role="radio" data-id="${s.id}" aria-checked="false"><b>${esc(s.title.replace(" 予選", ""))}</b><span>${esc(s.circuit)}</span></button>`,
    )
    .join("");
  $("sessions").addEventListener("click", (e) => {
    const btn = (e.target as HTMLElement).closest("button");
    if (btn) selectSession(btn.dataset.id!);
  });
  await selectSession(list.find((s) => s.id === h.s)?.id ?? list[list.length - 1].id, h.a, h.b);
}

async function selectSession(id: string, a?: number, b?: number) {
  S = await loadSession(id);
  for (const btn of $("sessions").querySelectorAll("button")) btn.setAttribute("aria-checked", String(btn.dataset.id === id));
  $("session-note").textContent = `${S.note}（${S.date}・${S.drivers.length} 人の最速ラップ）`;
  const opts = S.drivers
    .map((d, i) => `<option value="${d.num}">P${i + 1}  ${esc(d.code)}  ${esc(d.name)}（${esc(d.team)}） ${fmtLap(d.lap)}${d.q < 3 ? `（Q${d.q}）` : ""}</option>`)
    .join("");
  $<HTMLSelectElement>("drv-a").innerHTML = opts;
  $<HTMLSelectElement>("drv-b").innerHTML = opts;
  A = S.drivers.find((d) => d.num === a) ?? S.drivers[0];
  B = S.drivers.find((d) => d.num === b && d !== A) ?? (S.drivers[0] === A ? S.drivers[1] : S.drivers[0]);
  // 回転させたコース図の座標
  const rot = (S.rotation * Math.PI) / 180;
  xs = S.xy.map(([x, y]) => x * Math.cos(rot) - y * Math.sin(rot));
  ys = S.xy.map(([x, y]) => -(x * Math.sin(rot) + y * Math.cos(rot)));
  selectDrivers();
}

function selectDrivers() {
  $<HTMLSelectElement>("drv-a").value = String(A.num);
  $<HTMLSelectElement>("drv-b").value = String(B.num);
  pickColors();
  diffs = compare(S, A, B);
  focus = -1;
  T = 0;
  setPlaying(false);
  writeHash();
  drawTrack();
  drawCharts();
  drawTable();
  $("ai-out").innerHTML = "";
  update();
}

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

// ---- コース図 ----
const P = (s: number): [number, number] => [at(xs, S.step, s), at(ys, S.step, s)];
let trackSvg: SVGSVGElement;
let dotA: SVGGElement, dotB: SVGGElement, focusPath: SVGPathElement;

function pathFor(s0: number, s1: number) {
  const pts: string[] = [];
  for (let s = s0; s < s1; s += S.step) pts.push(P(s).map((v) => v.toFixed(1)).join(","));
  pts.push(P(s1).map((v) => v.toFixed(1)).join(","));
  return `M${pts.join("L")}`;
}

function el<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number>, parent?: Element) {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  parent?.appendChild(e);
  return e;
}

function drawTrack() {
  trackSvg = $("track") as unknown as SVGSVGElement;
  trackSvg.innerHTML = "";
  const minX = Math.min(...xs),
    maxX = Math.max(...xs),
    minY = Math.min(...ys),
    maxY = Math.max(...ys);
  const pad = Math.max(maxX - minX, maxY - minY) * 0.08;
  trackSvg.setAttribute("viewBox", `${minX - pad} ${minY - pad} ${maxX - minX + 2 * pad} ${maxY - minY + 2 * pad}`);
  const scale = Math.max(maxX - minX, maxY - minY) / 600; // 画面の 1px あたりの m（だいたい）
  trackSvg.style.setProperty("--k", String(scale));
  const full = pathFor(0, S.length);
  el("path", { d: full, class: "asphalt", "stroke-width": 26 * scale }, trackSvg);
  el("path", { d: full, class: "kerb", "stroke-width": 18 * scale }, trackSvg);
  // 区間：速かった人の色
  diffs.forEach((d, i) => {
    const p = el("path", { d: pathFor(d.section.start, d.section.end), class: "sec", stroke: Math.abs(d.dt) < 0.005 ? "#9aa3b2" : d.dt > 0 ? colA : colB, "stroke-width": 10 * scale, "data-i": i }, trackSvg);
    p.addEventListener("click", () => seekSection(i));
  });
  focusPath = el("path", { d: "", class: "focus", "stroke-width": 26 * scale }, trackSvg);
  // スタート・ゴール
  const [x0, y0] = P(0),
    [x1, y1] = P(S.step);
  const ang = Math.atan2(y1 - y0, x1 - x0) + Math.PI / 2;
  el("line", { x1: x0 - Math.cos(ang) * 22 * scale, y1: y0 - Math.sin(ang) * 22 * scale, x2: x0 + Math.cos(ang) * 22 * scale, y2: y0 + Math.sin(ang) * 22 * scale, class: "finish", "stroke-width": 6 * scale }, trackSvg);
  // コーナー番号：走る向きの左側に少し離して置く（コースの外に出しやすい向きを選ぶ）
  const cx = (minX + maxX) / 2,
    cy = (minY + maxY) / 2;
  for (const c of S.corners) {
    const [px, py] = P(c.s),
      [qx, qy] = P(Math.min(S.length, c.s + S.step));
    let nx = -(qy - py),
      ny = qx - px;
    const n = Math.hypot(nx, ny) || 1;
    nx /= n;
    ny /= n;
    if ((px - cx) * nx + (py - cy) * ny < 0) {
      nx = -nx;
      ny = -ny;
    }
    const g = el("g", { class: "corner", transform: `translate(${px + nx * 38 * scale},${py + ny * 38 * scale})` }, trackSvg);
    el("circle", { r: 11 * scale }, g);
    const t = el("text", { "font-size": 12 * scale, dy: 4 * scale }, g);
    t.textContent = `${c.n}${c.letter}`;
  }
  const dot = (cls: string, code: string) => {
    const g = el("g", { class: `dot ${cls}` }, trackSvg);
    el("circle", { r: 13 * scale }, g);
    const t = el("text", { "font-size": 11 * scale, dy: 4 * scale }, g);
    t.textContent = code;
    return g;
  };
  dotB = dot("b", B.code);
  dotA = dot("a", A.code);
}

// ---- 再生 ----
const endT = () => Math.max(A.lap, B.lap) + 0.3;
function setPlaying(p: boolean) {
  playing = p;
  $("play").textContent = p ? "停止" : "再生";
  $("play").setAttribute("aria-label", p ? "停止" : "再生");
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
    setPlaying(false);
  }
  update();
  if (playing) requestAnimationFrame(tick);
}
$("play").addEventListener("click", () => {
  if (!playing && T >= endT()) T = 0;
  setPlaying(!playing);
});
$<HTMLInputElement>("seek").addEventListener("input", (e) => {
  T = (Number((e.target as HTMLInputElement).value) / 1000) * endT();
  update();
});
for (const b of document.querySelectorAll<HTMLButtonElement>(".speeds button"))
  b.addEventListener("click", () => {
    rate = Number(b.dataset.rate);
    for (const x of document.querySelectorAll(".speeds button")) x.classList.toggle("on", x === b);
  });

function seekDistance(s: number) {
  T = timeAt(S, A, s);
  update();
}
function seekSection(i: number) {
  focus = i;
  const d = diffs[i];
  seekDistance(Math.max(0, d.section.start));
  for (const tr of document.querySelectorAll("#sections tbody tr")) tr.classList.toggle("on", Number((tr as HTMLElement).dataset.i) === i);
}

function boardHtml(d: Driver, s: number, cls: string) {
  const v = Math.round(at(d.v, S.step, s)),
    thr = Math.round(at(d.thr, S.step, s)),
    gear = d.gear[Math.min(d.gear.length - 1, Math.round(s / S.step))],
    brk = d.brk[Math.min(d.brk.length - 1, Math.round(s / S.step))];
  return `<div class="pane ${cls}"><div class="who"><span class="code">${esc(d.code)}</span><span class="name">${esc(d.name)}<small>${esc(d.team)}・${fmtLap(d.lap)}</small></span></div>
  <div class="gauges"><div class="spd"><b>${v}</b><small>km/h</small></div><div class="gear"><b>${gear || "N"}</b><small>ギア</small></div>
  <div class="pedals"><div class="bar thr"><i style="width:${thr}%"></i><span>アクセル</span></div><div class="lamp ${brk ? "on" : ""}">ブレーキ</div></div></div></div>`;
}

function update() {
  const sA = distAtTime(S, A, T),
    sB = distAtTime(S, B, T);
  const [ax, ay] = P(sA),
    [bx, by] = P(sB);
  dotA.setAttribute("transform", `translate(${ax},${ay})`);
  dotB.setAttribute("transform", `translate(${bx},${by})`);
  $<HTMLInputElement>("seek").value = String(Math.round((T / endT()) * 1000));
  $("clock").textContent = T.toFixed(3);
  $("board").innerHTML = boardHtml(A, sA, "a") + boardHtml(B, sB, "b");
  // 差：後ろの人がいる場所を、前の人が何秒前に通ったか
  const lead = sA >= sB ? A : B;
  const sBack = Math.min(sA, sB);
  const gapT = T - timeAt(S, lead, sBack);
  const gapM = Math.abs(sA - sB);
  $("gap").innerHTML =
    gapM < 0.5 && T > 0
      ? `<b>横に並んでいます</b>`
      : T === 0
        ? `<b>スタート</b>`
        : `<span class="c" style="color:${lead === A ? colA : colB}">${esc(lead.code)}</span> が <b>${Math.max(0, gapT).toFixed(3)} 秒</b> 前<small>（${Math.round(gapM)} m）</small>`;
  // グラフの今の位置
  for (const c of document.querySelectorAll<SVGLineElement>(".cursor")) {
    const x = Number(c.dataset.x0) + (sA / S.length) * Number(c.dataset.w);
    c.setAttribute("x1", String(x));
    c.setAttribute("x2", String(x));
  }
  focusPath.setAttribute("d", focus >= 0 ? pathFor(diffs[focus].section.start, diffs[focus].section.end) : "");
}

// ---- グラフ（距離が横軸。速度 2 本と、タイム差 1 本）----
function drawCharts() {
  const box = $("charts");
  const W = Math.max(320, box.clientWidth),
    L = 44,
    R = 12;
  const w = W - L - R;
  const X = (s: number) => L + (s / S.length) * w;
  const sAt = (i: number) => Math.min(i * S.step, S.length);
  $("legend").innerHTML = `<span><i class="sw a"></i>${esc(A.code)} ${esc(A.name)}</span><span><i class="sw b"></i>${esc(B.code)} ${esc(B.name)}</span>`;

  const chart = (H: number, top: number, bottom: number, lines: { vals: number[]; cls: string }[], ticks: number[], fmt: (v: number) => string, title: string, zero = false) => {
    const Y = (v: number) => 10 + ((top - v) / (top - bottom)) * (H - 30);
    let g = `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" class="chart" role="img" aria-label="${esc(title)}">`;
    g += `<text x="${L}" y="9" class="ctitle">${esc(title)}</text>`;
    for (const t of ticks) g += `<line x1="${L}" x2="${W - R}" y1="${Y(t)}" y2="${Y(t)}" class="${zero && t === 0 ? "zero" : "grid"}"/><text x="${L - 6}" y="${Y(t) + 4}" class="ytick">${fmt(t)}</text>`;
    // 区間の区切りとコーナー番号
    for (const d of diffs) g += `<line x1="${X(d.section.end)}" x2="${X(d.section.end)}" y1="10" y2="${H - 20}" class="sep"/>`;
    for (const c of S.corners) g += `<text x="${X(c.s)}" y="${H - 6}" class="ctick">${c.n}${c.letter}</text>`;
    for (const ln of lines) {
      const pts = ln.vals.map((v, i) => `${X(sAt(i)).toFixed(1)},${Y(v).toFixed(1)}`).join(" ");
      g += `<polyline points="${pts}" class="ln ${ln.cls}"/>`;
    }
    g += `<line class="cursor" data-x0="${L}" data-w="${w}" x1="${L}" x2="${L}" y1="10" y2="${H - 20}"/>`;
    g += `<line class="hover" x1="0" x2="0" y1="10" y2="${H - 20}" visibility="hidden"/>`;
    return g + `</svg>`;
  };
  const vmax = Math.ceil(Math.max(...A.v, ...B.v) / 50) * 50;
  const delta = A.t.map((ta, i) => B.t[i] - ta);
  const dmax = Math.max(0.1, ...delta.map(Math.abs));
  const step = dmax > 0.6 ? 0.5 : dmax > 0.3 ? 0.2 : 0.1;
  const top = Math.ceil(dmax / step) * step;
  const dt: number[] = [];
  for (let v = -top; v <= top + 1e-9; v += step) dt.push(Math.round(v * 10) / 10);
  box.innerHTML =
    chart(200, vmax, 50, [{ vals: B.v, cls: "b" }, { vals: A.v, cls: "a" }], [100, 200, 300].filter((v) => v <= vmax), (v) => String(v), "速度（km/h）") +
    chart(150, top, -top, [{ vals: delta, cls: "d" }], dt, (v) => (v > 0 ? `+${v}` : String(v)), `タイム差（${B.code} − ${A.code}、秒。上ほど ${B.code} が遅れている）`, true) +
    `<div class="tip" hidden></div>`;
  const tip = box.querySelector<HTMLElement>(".tip")!;
  for (const svg of box.querySelectorAll<SVGSVGElement>("svg")) {
    const sFromEvent = (e: PointerEvent) => {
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
      tip.innerHTML = `<b>${Math.round(s)} m</b>${sec ? `・${esc(sec.section.label)}` : ""}<br><span class="sw a"></span>${esc(A.code)} ${Math.round(at(A.v, S.step, s))} km/h<br><span class="sw b"></span>${esc(B.code)} ${Math.round(at(B.v, S.step, s))} km/h<br>差 ${sign(timeAt(S, B, s) - timeAt(S, A, s))} 秒`;
      const br = box.getBoundingClientRect();
      const x = e.clientX - br.left;
      tip.style.left = `${Math.min(br.width - 170, Math.max(0, x + 12))}px`;
      tip.style.top = `${e.clientY - br.top + 12}px`;
    });
    svg.addEventListener("pointerleave", () => {
      tip.hidden = true;
      for (const h of box.querySelectorAll(".hover")) h.setAttribute("visibility", "hidden");
    });
    svg.addEventListener("click", (e) => seekDistance(sFromEvent(e)));
  }
  update();
}
let rz = 0;
addEventListener("resize", () => {
  clearTimeout(rz);
  rz = window.setTimeout(() => S && drawCharts(), 150);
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
  $("sections").innerHTML = `<thead><tr><th>区間</th><th>速かった人</th><th>稼いだ秒</th><th>区間の終わりの差<br><small>${esc(B.code)}−${esc(A.code)}</small></th><th>ブレーキの踏み始め</th><th>最低速度<br><small>${esc(A.code)} / ${esc(B.code)} km/h</small></th></tr></thead><tbody>${rows}</tbody>`;
  $("sections").querySelector("tbody")!.addEventListener("click", (e) => {
    const tr = (e.target as HTMLElement).closest("tr");
    if (tr) seekSection(Number(tr.dataset.i));
  });
}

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
  $("board").innerHTML = `<p class="err">${esc(String(e))}</p>`;
});
