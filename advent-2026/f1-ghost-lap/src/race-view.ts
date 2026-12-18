// 決勝の全周の表示：結果のカード・2 人の差・順位・周回タイム・前後の入れ替わり
import { cleanLaps, gapSeries, neutralAt, summary, swaps, type Race, type RaceDriver } from "../lib/race.js";

const $ = (id: string) => document.getElementById(id)!;
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const fmtLap = (t: number) => `${Math.floor(t / 60)}:${(t % 60).toFixed(3).padStart(6, "0")}`;
/** 1 画面に収めるレイアウト（style.css と同じ条件） */
export const FIT = "(min-width: 1100px) and (min-height: 680px)";
const NEUTRAL_LABEL = { SC: "SC", VSC: "VSC", RED: "赤旗" } as const;

const cache = new Map<string, Race | null>();
async function load(id: string): Promise<Race | null> {
  if (!cache.has(id)) {
    const r = await fetch(`/data/${id}-race.json`);
    cache.set(id, r.ok ? ((await r.json()) as Race) : null);
  }
  return cache.get(id)!;
}

let ctx: { race: Race; A: RaceDriver; B: RaceDriver; colA: string; colB: string } | null = null;

export async function showRace(id: string, a: number, b: number, colA: string, colB: string) {
  const race = await load(id);
  const note = $("race-note");
  for (const id of ["race-cards", "race-gap", "race-pos", "race-lap", "race-swaps"]) $(id).innerHTML = "";
  if (!race) {
    note.textContent = "この予選の決勝のデータはありません。";
    return;
  }
  const A = race.drivers.find((d) => d.num === a),
    B = race.drivers.find((d) => d.num === b);
  note.textContent = `${race.title}（${race.date}）・全 ${race.laps} 周`;
  if (!A || !B) {
    note.textContent += `。${!A ? `#${a}` : `#${b}`} はこの決勝を走っていません。`;
    return;
  }
  ctx = { race, A, B, colA, colB };
  for (const e of document.querySelectorAll("#mode-race .ka")) e.textContent = A.code;
  for (const e of document.querySelectorAll("#mode-race .kb")) e.textContent = B.code;
  drawCards();
  drawAll();
}

function drawAll() {
  if (!ctx) return;
  drawGap();
  drawPos();
  drawLap();
  drawSwaps();
}
let rz = 0;
addEventListener("resize", () => {
  clearTimeout(rz);
  rz = window.setTimeout(() => {
    if (!$("mode-race").hidden) drawAll();
  }, 150);
});

// ---- 結果のカード ----
function drawCards() {
  const { race, A, B } = ctx!;
  const g = gapSeries(A, B);
  let lastBoth = -1;
  g.forEach((v, i) => v != null && (lastBoth = i));
  const card = (d: RaceDriver, k: "a" | "b") => {
    const s = summary(race, d);
    const res = d.status === "完走" ? `<b class="big">P${s.finish}</b>` : `<b class="big dnf">${esc(d.status)}</b>`;
    const stops = s.stops.length ? `${s.stops.length} 回（${s.stops.join("・")} 周目）` : "なし";
    return `<div class="rcard ${k}">
      <div class="rc-head"><span class="bar"></span><span class="num">${d.num}</span><span class="code">${esc(d.code)}</span><span class="name">${esc(d.name)}</span></div>
      <div class="rc-res">${res}<span>${d.status === "完走" ? "決勝の順位" : `${d.laps} 周で終了`}</span></div>
      <dl>
        <div><dt>1 周目の順位</dt><dd>${s.firstLapPos ? `P${s.firstLapPos}` : "—"}</dd></div>
        <div><dt>ピット</dt><dd>${stops}</dd></div>
        <div><dt>最速の周</dt><dd>${s.best ? `${fmtLap(s.best.t)}（${s.best.lap} 周目）` : "—"}</dd></div>
        <div><dt>ふだんのペース</dt><dd>${s.pace ? fmtLap(s.pace) : "—"}<small>ピット・SC の周を除いた中央値</small></dd></div>
      </dl></div>`;
  };
  let head = "";
  if (lastBoth >= 0) {
    const v = g[lastBoth]!;
    const front = v >= 0 ? A : B,
      back = front === A ? B : A;
    const lapsDiff = front.laps - back.laps;
    head =
      lastBoth + 1 === race.laps || (A.status === "完走" && B.status === "完走" && lapsDiff === 0)
        ? `<b>${esc(front.code)}</b> が <b>${Math.abs(v).toFixed(1)} 秒</b> 前でゴール`
        : lapsDiff > 0 && back.status === "完走"
          ? `<b>${esc(front.code)}</b> が前。${esc(back.code)} は ${lapsDiff} 周遅れでゴール`
          : `${lastBoth + 1} 周目まで一緒に走り、そのとき <b>${esc(front.code)}</b> が ${Math.abs(v).toFixed(1)} 秒前`;
  }
  $("race-cards").innerHTML = `${head ? `<p class="race-head">${head}</p>` : ""}${card(A, "a")}${card(B, "b")}`;
}

// ---- グラフの共通部分（横軸は周）----
interface Frame {
  W: number;
  H: number;
  L: number;
  R: number;
  top: number;
  bottom: number;
  X: (lap: number) => number;
}
function frame(box: HTMLElement, H: number, bottomPad = 22): Frame {
  const { race } = ctx!;
  // 1 画面のレイアウトでは、枠の高さに合わせる
  if (matchMedia(FIT).matches && box.clientHeight > 100) H = box.clientHeight - 4;
  const W = Math.max(280, box.clientWidth),
    L = 46,
    R = 12;
  return { W, H, L, R, top: 10, bottom: H - bottomPad, X: (lap) => L + ((lap - 0.5) / race.laps) * (W - L - R) };
}
function axisAndBands(f: Frame) {
  const { race } = ctx!;
  let g = "";
  for (const n of race.neutral) {
    const x0 = f.X(n.from - 0.5),
      x1 = f.X(n.to + 0.5);
    g += `<rect x="${x0}" y="${f.top}" width="${Math.max(3, x1 - x0)}" height="${f.bottom - f.top}" class="band ${n.kind}"/><text x="${(x0 + x1) / 2}" y="${f.top + 11}" class="band-label">${NEUTRAL_LABEL[n.kind]}</text>`;
  }
  const step = race.laps > 60 ? 10 : 5;
  for (let lap = step; lap <= race.laps; lap += step) g += `<text x="${f.X(lap)}" y="${f.H - 6}" class="ctick">${lap}</text>`;
  g += `<text x="${f.X(1)}" y="${f.H - 6}" class="ctick">1</text>`;
  return g;
}
function polyline(vals: (number | null)[], X: (lap: number) => number, Y: (v: number) => number, cls: string) {
  // null で線を切る
  let d = "",
    pen = false;
  vals.forEach((v, i) => {
    if (v == null) return void (pen = false);
    d += `${pen ? "L" : "M"}${X(i + 1).toFixed(1)},${Y(v).toFixed(1)}`;
    pen = true;
  });
  return `<path d="${d}" class="ln ${cls}"/>`;
}
function niceStep(range: number) {
  for (const s of [1, 2, 5, 10, 20, 30, 60, 120]) if (range / s <= 5) return s;
  return 300;
}
/** なぞると、その周の数字を出す */
function hover(box: HTMLElement, f: Frame, text: (lap: number) => string) {
  const svg = box.querySelector("svg")!;
  const tip = box.querySelector<HTMLElement>(".tip")!;
  const line = svg.querySelector<SVGLineElement>(".hover")!;
  const { race } = ctx!;
  svg.addEventListener("pointermove", (e) => {
    const r = svg.getBoundingClientRect();
    const x = ((e.clientX - r.left) / r.width) * f.W;
    const lap = Math.max(1, Math.min(race.laps, Math.round(((x - f.L) / (f.W - f.L - f.R)) * race.laps + 0.5)));
    line.setAttribute("x1", String(f.X(lap)));
    line.setAttribute("x2", String(f.X(lap)));
    line.setAttribute("visibility", "visible");
    tip.hidden = false;
    tip.innerHTML = text(lap);
    const br = box.getBoundingClientRect();
    tip.style.left = `${Math.min(br.width - 200, Math.max(0, e.clientX - br.left + 12))}px`;
    tip.style.top = `${e.clientY - br.top + 12}px`;
  });
  svg.addEventListener("pointerleave", () => {
    tip.hidden = true;
    line.setAttribute("visibility", "hidden");
  });
}
function lapInfo(lap: number) {
  const { race, A, B } = ctx!;
  const g = gapSeries(A, B)[lap - 1];
  const n = neutralAt(race, lap);
  const row = (d: RaceDriver, k: string) => {
    const t = d.lapTime[lap - 1],
      p = d.pos[lap - 1];
    const pit = d.pits.some((x) => x.lap === lap) ? "　ピットイン" : "";
    return `<span class="sw ${k}"></span>${esc(d.code)} ${p ? `P${p}` : "—"}　${t ? fmtLap(t) : "—"}${pit}`;
  };
  const gap = g == null ? "" : `<br>差 ${Math.abs(g).toFixed(1)} 秒（${esc((g >= 0 ? A : B).code)} が前）`;
  return `<b>${lap} 周目</b>${n ? `（${NEUTRAL_LABEL[n.kind]}）` : ""}<br>${row(A, "a")}<br>${row(B, "b")}${gap}`;
}
function pitMarks(f: Frame, d: RaceDriver, k: "a" | "b", y: number, up: boolean) {
  return d.pits
    .map((p) => {
      const x = f.X(p.lap);
      const pts = up ? `${x - 5},${y + 4} ${x + 5},${y + 4} ${x},${y - 5}` : `${x - 5},${y - 4} ${x + 5},${y - 4} ${x},${y + 5}`;
      return `<polygon points="${pts}" class="pit ${k}"><title>${esc(d.code)} ${p.lap} 周目にピット${p.lane ? `（ピットレーン ${p.lane} 秒）` : ""}</title></polygon>`;
    })
    .join("");
}

// ---- 2 人の差 ----
function drawGap() {
  const { A, B } = ctx!;
  const box = $("race-gap");
  const f = frame(box, 220);
  const g = gapSeries(A, B);
  const m = Math.max(1, ...g.map((v) => Math.abs(v ?? 0)));
  const st = niceStep(m);
  const top = Math.ceil(m / st) * st;
  const Y = (v: number) => f.top + 14 + ((top - v) / (2 * top)) * (f.bottom - f.top - 28);
  let s = `<svg viewBox="0 0 ${f.W} ${f.H}" width="${f.W}" height="${f.H}" class="chart" role="img" aria-label="2 人の差（周ごと）">`;
  s += axisAndBands(f);
  for (let v = -top; v <= top; v += st)
    s += `<line x1="${f.L}" x2="${f.W - f.R}" y1="${Y(v)}" y2="${Y(v)}" class="${v === 0 ? "zero" : "grid"}"/><text x="${f.L - 6}" y="${Y(v) + 4}" class="ytick">${v === 0 ? "0" : Math.abs(v)}</text>`;
  s += `<text x="${f.L + 4}" y="${Y(top) + 14}" class="side a">${esc(A.code)} が前 ↑</text><text x="${f.L + 4}" y="${Y(-top) - 6}" class="side b">${esc(B.code)} が前 ↓</text>`;
  // 上（A が前）と下（B が前）で塗り分ける
  const area = (sign: 1 | -1, cls: string) => {
    let d = "";
    let run: string[] = [];
    const flush = () => {
      if (run.length) d += `M${run[0].split(",")[0]},${Y(0)}L${run.join("L")}L${run[run.length - 1].split(",")[0]},${Y(0)}Z`;
      run = [];
    };
    g.forEach((v, i) => {
      if (v == null) return flush();
      run.push(`${f.X(i + 1).toFixed(1)},${Y(sign > 0 ? Math.max(0, v) : Math.min(0, v)).toFixed(1)}`);
    });
    flush();
    return `<path d="${d}" class="area ${cls}"/>`;
  };
  s += area(1, "a") + area(-1, "b");
  s += polyline(g, f.X, Y, "d");
  s += pitMarks(f, A, "a", Y(top) + 2, false) + pitMarks(f, B, "b", Y(-top) - 2, true);
  s += `<line class="hover" x1="0" x2="0" y1="${f.top}" y2="${f.bottom}" visibility="hidden"/></svg><div class="tip" hidden></div>`;
  box.innerHTML = s;
  hover(box, f, lapInfo);
}

// ---- 順位 ----
function drawPos() {
  const { race, A, B } = ctx!;
  const box = $("race-pos");
  const f = frame(box, 200);
  // 縦の範囲は 2 人がいた順位まで（ずっと前の方なら P1〜P5 くらいに寄せる）
  const worst = Math.max(...[...A.pos, ...B.pos].filter((p): p is number => p != null));
  const n = Math.min(race.drivers.length, Math.max(5, worst + 1));
  const Y = (p: number) => f.top + 6 + ((p - 1) / (n - 1)) * (f.bottom - f.top - 12);
  let s = `<svg viewBox="0 0 ${f.W} ${f.H}" width="${f.W}" height="${f.H}" class="chart" role="img" aria-label="順位（周ごと）">`;
  s += axisAndBands(f);
  for (const p of (n <= 8 ? [1, 2, 3, 4, 5, 6, 7, 8] : [1, 5, 10, 15, 20]).filter((p) => p <= n)) s += `<line x1="${f.L}" x2="${f.W - f.R}" y1="${Y(p)}" y2="${Y(p)}" class="grid"/><text x="${f.L - 6}" y="${Y(p) + 4}" class="ytick">P${p}</text>`;
  s += polyline(B.pos, f.X, Y, "b") + polyline(A.pos, f.X, Y, "a");
  const dot = (d: RaceDriver, k: string) =>
    d.pits
      .filter((p) => d.pos[p.lap] != null)
      .map((p) => `<circle cx="${f.X(p.lap + 1)}" cy="${Y(d.pos[p.lap]!)}" r="3.5" class="pitdot ${k}"/>`)
      .join("");
  s += dot(A, "a") + dot(B, "b");
  s += `<line class="hover" x1="0" x2="0" y1="${f.top}" y2="${f.bottom}" visibility="hidden"/></svg><div class="tip" hidden></div>`;
  box.innerHTML = s;
  hover(box, f, lapInfo);
}

// ---- 周回タイム ----
function drawLap() {
  const { race, A, B } = ctx!;
  const box = $("race-lap");
  const f = frame(box, 220);
  // 縦の範囲は「ふつうの周」（ピット・SC の周を除く）に合わせる。はみ出す周は上の端に ▲
  const clean = [...cleanLaps(race, A), ...cleanLaps(race, B)].map((x) => x.t).sort((a, b) => a - b);
  const all = clean.length ? clean : [...A.lapTime, ...B.lapTime].filter((t): t is number => t != null).sort((a, b) => a - b);
  if (!all.length) return;
  const lo = Math.floor(all[0]);
  const hi = Math.ceil(Math.max(lo + 3, all[Math.floor((all.length - 1) * 0.9)] + 3));
  const Y = (t: number) => f.top + 14 + ((hi - Math.min(t, hi)) / (hi - lo)) * (f.bottom - f.top - 14);
  let s = `<svg viewBox="0 0 ${f.W} ${f.H}" width="${f.W}" height="${f.H}" class="chart" role="img" aria-label="周回タイム（周ごと）">`;
  s += axisAndBands(f);
  const st = niceStep(hi - lo);
  for (let t = Math.ceil(lo / st) * st; t <= hi; t += st) s += `<line x1="${f.L}" x2="${f.W - f.R}" y1="${Y(t)}" y2="${Y(t)}" class="grid"/><text x="${f.L - 6}" y="${Y(t) + 4}" class="ytick">${fmtLap(t).replace(/\.000$/, "")}</text>`;
  const clip = (d: RaceDriver, k: string) =>
    d.lapTime
      .map((t, i) => (t != null && t > hi ? `<text x="${f.X(i + 1)}" y="${f.top + 10}" class="over ${k}">▲</text>` : ""))
      .join("");
  s += polyline(B.lapTime, f.X, Y, "b") + polyline(A.lapTime, f.X, Y, "a") + clip(A, "a") + clip(B, "b");
  s += `<line class="hover" x1="0" x2="0" y1="${f.top}" y2="${f.bottom}" visibility="hidden"/></svg><div class="tip" hidden></div>`;
  box.innerHTML = s;
  hover(box, f, lapInfo);
}

// ---- 前後の入れ替わり ----
function drawSwaps() {
  const { race, A, B } = ctx!;
  const list = swaps(race, A, B);
  const code = (k: "a" | "b") => esc((k === "a" ? A : B).code);
  const first = gapSeries(A, B).find((v) => v != null);
  if (!list.length) {
    $("race-swaps").innerHTML = first == null ? "" : `<li class="none">1 周目から最後まで、ずっと <b>${code(first >= 0 ? "a" : "b")}</b> が前でした。</li>`;
    return;
  }
  const why = (w: (typeof list)[number]) =>
    w.why === "pit" ? `${w.pitBy.map(code).join("・")} のピットで` : w.why === "neutral" ? `${NEUTRAL_LABEL[neutralAt(race, w.lap)!.kind]} の間に` : "コース上で";
  $("race-swaps").innerHTML =
    `<li class="none">1 周目は <b>${code(first! >= 0 ? "a" : "b")}</b> が前。そこから ${list.length} 回入れ替わりました。</li>` +
    list.map((w) => `<li><span class="lap">${w.lap} 周目</span><span class="sw ${w.ahead}"></span><b>${code(w.ahead)}</b> が前に（${why(w)}）</li>`).join("");
}
