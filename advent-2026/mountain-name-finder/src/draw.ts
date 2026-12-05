// 山並み（360°）と、写真の上の線・名前を canvas に描く
import type { Fit, PlacedLabel } from "../lib/match.js";
import type { Panorama, VisiblePeak } from "../lib/panorama.js";
import type { Skyline } from "../lib/skyline.js";

const DEG = Math.PI / 180;
export const PX_PER_DEG = 10; // 山並みの絵：1° を 10 画素に（縦も横も同じ）

/** 遠いほど淡く、青っぽく（空気遠近法） */
function shade(dist: number, maxDist: number): string {
  const t = Math.min(1, Math.sqrt(dist / maxDist));
  const near = [52, 84, 62],
    far = [176, 196, 214];
  const c = near.map((v, i) => Math.round(v + (far[i] - v) * t));
  return `rgb(${c[0]},${c[1]},${c[2]})`;
}

export interface PanoLayout {
  width: number;
  height: number;
  top: number; // 一番上の仰角
  bottom: number;
  y: (angle: number) => number;
  x: (az: number) => number;
}

export function drawPanorama(cv: HTMLCanvasElement, p: Panorama, labels: VisiblePeak[], frame?: { az: number; hfov: number } | null): { layout: PanoLayout; hits: { x: number; y: number; w: number; h: number; peak: VisiblePeak }[] } {
  let hi = -90,
    lo = 90;
  for (let i = 0; i < p.n; i++) {
    hi = Math.max(hi, p.sky[i]);
    lo = Math.min(lo, p.sky[i]);
  }
  const top = hi + 2.2,
    bottom = Math.min(lo, 0) - 1.2;
  const W = p.n * (p.azStep * PX_PER_DEG),
    labelBand = 70;
  const H = Math.round((top - bottom) * PX_PER_DEG) + labelBand;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  cv.width = W * dpr;
  cv.height = H * dpr;
  cv.style.width = `${W}px`;
  cv.style.height = `${H}px`;
  const g = cv.getContext("2d")!;
  g.scale(dpr, dpr);
  const y = (a: number) => labelBand + (top - a) * PX_PER_DEG;
  const x = (az: number) => (((az % 360) + 360) % 360) * PX_PER_DEG;
  // 空
  const sky = g.createLinearGradient(0, labelBand, 0, H);
  sky.addColorStop(0, "#9cc3e4");
  sky.addColorStop(1, "#e9f1f7");
  g.fillStyle = sky;
  g.fillRect(0, 0, W, H);
  // 地形：方位ごとに、見えている区切りを遠い順に塗る（手前が上に重なる）
  const colW = p.azStep * PX_PER_DEG;
  for (let i = 0; i < p.n; i++) {
    const L = p.layers[i];
    for (let k = 0; k < L.length; k += 3) {
      const a0 = Math.max(L[k], bottom),
        a1 = L[k + 1];
      if (a1 < bottom) continue;
      g.fillStyle = shade(L[k + 2], p.maxDist);
      g.fillRect(i * colW, y(a1), colW + 0.5, y(a0) - y(a1) + 0.5);
    }
  }
  // 地平線（仰角 0）と方位の目盛り
  g.strokeStyle = "rgba(0,0,0,0.15)";
  g.setLineDash([3, 4]);
  g.beginPath();
  g.moveTo(0, y(0));
  g.lineTo(W, y(0));
  g.stroke();
  g.setLineDash([]);
  g.fillStyle = "rgba(20,30,40,0.7)";
  g.font = "11px system-ui, sans-serif";
  const dirs = ["北", "北東", "東", "南東", "南", "南西", "西", "北西"];
  for (let a = 0; a < 360; a += 15) {
    const xx = x(a);
    g.fillRect(xx, H - 8, 1, 8);
    if (a % 45 === 0) g.fillText(`${dirs[a / 45]} ${a}°`, xx + 3, H - 10);
    else g.fillText(`${a}°`, xx + 3, H - 2);
  }
  // 写真に写っている範囲
  if (frame) {
    const x0 = x(frame.az - frame.hfov / 2),
      x1 = x(frame.az + frame.hfov / 2);
    g.strokeStyle = "#e3a008";
    g.lineWidth = 2;
    const rect = (a: number, b: number) => g.strokeRect(a, labelBand - 2, b - a, H - labelBand - 14);
    if (x1 >= x0) rect(x0, x1);
    else {
      rect(x0, W);
      rect(0, x1);
    }
    g.lineWidth = 1;
  }
  // 山の名前：重ならないように段をずらす
  const hits: { x: number; y: number; w: number; h: number; peak: VisiblePeak }[] = [];
  g.font = "bold 12px system-ui, sans-serif";
  const rows: number[] = [];
  for (const v of [...labels].sort((a, b) => a.az - b.az)) {
    const px = x(v.az),
      py = y(v.angle);
    const text = v.name;
    const w = g.measureText(text).width + 8;
    let row = 0;
    while (rows[row] != null && rows[row] > px - w / 2 - 4) row++;
    rows[row] = px + w / 2;
    const ty = 16 + row * 17;
    g.strokeStyle = "rgba(20,30,40,0.45)";
    g.beginPath();
    g.moveTo(px, ty + 4);
    g.lineTo(px, py - 2);
    g.stroke();
    g.fillStyle = v.wd ? "#12303f" : "#3d5562";
    g.fillStyle = "rgba(255,255,255,0.85)";
    g.fillRect(px - w / 2, ty - 11, w, 15);
    g.fillStyle = "#12303f";
    g.fillText(text, px - w / 2 + 4, ty);
    hits.push({ x: px - w / 2, y: ty - 11, w, h: 15, peak: v });
  }
  return { layout: { width: W, height: H, top, bottom, y, x }, hits };
}

/** 写真の上に：取り出した稜線（白い点線）、計算した稜線（色）、山の名前 */
export function drawPhoto(cv: HTMLCanvasElement, img: CanvasImageSource & { width: number; height: number }, sk: Skyline | null, fit: Fit | null, p: Panorama | null, labels: PlacedLabel[]): void {
  const maxW = Math.min(960, cv.parentElement?.clientWidth ?? 960);
  const scale = maxW / img.width;
  const W = Math.round(img.width * scale),
    H = Math.round(img.height * scale);
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  cv.width = W * dpr;
  cv.height = H * dpr;
  cv.style.width = `${W}px`;
  cv.style.height = `${H}px`;
  const g = cv.getContext("2d")!;
  g.scale(dpr, dpr);
  g.drawImage(img, 0, 0, W, H);
  if (!sk) return;
  const sx = W / sk.width,
    sy = H / sk.height;
  // 写真から取り出した稜線
  g.strokeStyle = "rgba(255,255,255,0.9)";
  g.setLineDash([4, 4]);
  g.lineWidth = 2;
  g.beginPath();
  for (let x = 0; x < sk.width; x++) {
    const yy = sk.y[x] * sy;
    if (x) g.lineTo(x * sx, yy);
    else g.moveTo(0, yy);
  }
  g.stroke();
  g.setLineDash([]);
  if (!fit || !p) return;
  // 計算した稜線（合わせた向き・画角・傾きで写真に重ねる）
  const F = sk.width / 2 / Math.tan((fit.hfov / 2) * DEG);
  g.strokeStyle = "#e3a008";
  g.lineWidth = 2;
  g.beginPath();
  for (let x = 0; x <= sk.width; x += 2) {
    const dx = x - sk.width / 2;
    const az = fit.az + Math.atan(dx / F) / DEG;
    const i = Math.round((((az % 360) + 360) % 360) / p.azStep) % p.n;
    const yy = (sk.height / 2 - Math.tan((p.sky[i] - fit.tilt) * DEG) * Math.hypot(F, dx)) * sy;
    if (x) g.lineTo(x * sx, yy);
    else g.moveTo(0, yy);
  }
  g.stroke();
  // 山の名前
  g.font = "bold 14px system-ui, sans-serif";
  const rows: number[] = [];
  for (const l of [...labels].sort((a, b) => a.x - b.x)) {
    const px = l.x * sx,
      py = l.y * sy;
    const text = `${l.name} ${l.ele.toLocaleString()}m`;
    const w = g.measureText(text).width + 10;
    let row = 0;
    while (rows[row] != null && rows[row] > px - w / 2 - 4) row++;
    rows[row] = px + w / 2;
    const ty = Math.max(20, py - 40 - row * 22);
    g.strokeStyle = "rgba(255,255,255,0.9)";
    g.lineWidth = 1.5;
    g.beginPath();
    g.moveTo(px, ty + 5);
    g.lineTo(px, py - 3);
    g.stroke();
    g.fillStyle = "rgba(18,48,63,0.82)";
    g.fillRect(px - w / 2, ty - 14, w, 20);
    g.fillStyle = "#fff";
    g.fillText(text, px - w / 2 + 5, ty + 1);
  }
}
