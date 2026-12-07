// 高さの変化のグラフ（横：放してからの分、縦：高さ km）。インライン SVG。なぞると、その時刻の高さ・風が出る
import type { Flight } from "../lib/sim.js";

// 横幅は画面に合わせる（viewBox を広げて縮めると、文字が大きくなりすぎる）
let W = 640;
const H = 220,
  L = 44,
  R = 12,
  T = 12,
  B = 28;

export interface Chart {
  /** アニメーションの今の位置（0〜pts.length-1） */
  setCursor(i: number | null): void;
}

export function drawChart(el: HTMLElement, f: Flight, onHover: (i: number | null) => void): Chart {
  W = Math.max(320, Math.round(el.clientWidth || 640));
  const pts = f.pts;
  const t0 = pts[0].t;
  const tMax = (pts[pts.length - 1].t - t0) / 60_000;
  const aMax = Math.ceil(Math.max(...pts.map((p) => p.alt)) / 5000) * 5;
  const x = (min: number) => L + (min / tMax) * (W - L - R);
  const y = (km: number) => T + (1 - km / aMax) * (H - T - B);
  const d = pts.map((p, i) => `${i ? "L" : "M"}${x((p.t - t0) / 60_000).toFixed(1)},${y(p.alt / 1000).toFixed(1)}`).join("");
  const xt: number[] = [];
  const step = W < 480 ? 60 : tMax > 150 ? 30 : 20;
  for (let m = 0; m <= tMax; m += step) xt.push(m);
  const yt: number[] = [];
  for (let k = 0; k <= aMax; k += 5) yt.push(k);
  const b = f.burst;
  const bx = x((b.t - t0) / 60_000),
    by = y(b.alt / 1000);
  el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" class="chart" role="img" aria-label="高さの変化：${Math.round((b.t - t0) / 60_000)} 分で ${Math.round(b.alt).toLocaleString()} m まで上がって割れ、${Math.round(tMax)} 分で着地">
    ${yt.map((k) => `<line class="grid" x1="${L}" x2="${W - R}" y1="${y(k)}" y2="${y(k)}"/><text class="tick" x="${L - 6}" y="${y(k) + 4}" text-anchor="end">${k} km</text>`).join("")}
    ${xt.map((m) => `<text class="tick" x="${x(m)}" y="${H - 8}" text-anchor="middle">${m} 分</text>`).join("")}
    <path class="line" d="${d}"/>
    <circle class="burst" cx="${bx}" cy="${by}" r="4.5"/>
    <text class="note" x="${bx + 8}" y="${by + 4}">割れる</text>
    <g class="cursor" hidden><line class="cline" y1="${T}" y2="${H - B}"/><circle class="cdot" r="4.5"/></g>
    <rect class="hit" x="${L}" y="${T}" width="${W - L - R}" height="${H - T - B}"/>
  </svg><div class="tip" hidden></div>`;
  const svg = el.querySelector("svg")!;
  const cur = svg.querySelector<SVGGElement>(".cursor")!;
  const tip = el.querySelector<HTMLElement>(".tip")!;
  const set = (i: number | null, showTip = false) => {
    if (i == null) {
      cur.setAttribute("hidden", "");
      tip.hidden = true;
      return;
    }
    const p = pts[i];
    const cx = x((p.t - t0) / 60_000),
      cy = y(p.alt / 1000);
    cur.removeAttribute("hidden");
    cur.querySelector(".cline")!.setAttribute("x1", String(cx));
    cur.querySelector(".cline")!.setAttribute("x2", String(cx));
    cur.querySelector(".cdot")!.setAttribute("cx", String(cx));
    cur.querySelector(".cdot")!.setAttribute("cy", String(cy));
    if (showTip) {
      tip.hidden = false;
      tip.innerHTML = `<b>${Math.round((p.t - t0) / 60_000)} 分</b>　高さ ${Math.round(p.alt).toLocaleString()} m<br>風 ${Math.round(p.speed)} m/s（${p.up ? "上昇中" : "落下中"}）`;
      const r = svg.getBoundingClientRect();
      const px = (cx / W) * r.width;
      tip.style.left = `${Math.min(r.width - 170, Math.max(0, px + 10))}px`;
      tip.style.top = `${(cy / H) * r.height - 10}px`;
    } else tip.hidden = true;
  };
  const hit = svg.querySelector<SVGRectElement>(".hit")!;
  const move = (ev: PointerEvent) => {
    const r = svg.getBoundingClientRect();
    const sx = ((ev.clientX - r.left) / r.width) * W;
    const min = Math.max(0, Math.min(tMax, ((sx - L) / (W - L - R)) * tMax));
    const target = t0 + min * 60_000;
    let i = Math.round(((target - t0) / (pts[pts.length - 1].t - t0)) * (pts.length - 1));
    i = Math.max(0, Math.min(pts.length - 1, i));
    set(i, true);
    onHover(i);
  };
  hit.addEventListener("pointermove", move);
  hit.addEventListener("pointerdown", move);
  hit.addEventListener("pointerleave", () => {
    set(null);
    onHover(null);
  });
  return { setCursor: (i) => set(i) };
}
