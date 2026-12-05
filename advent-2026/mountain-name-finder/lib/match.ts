// 写真の稜線と、計算した山並みの稜線を照らし合わせる（画面と評価で同じものを使う）
//
// 分からないもの：写真の真ん中の方位（az）、写っている横の幅（画角 hfov）、カメラの上下の傾き（tilt）。横の傾き（回転）は 0 とみる
// 写真の列 x は、方位 az + atan((x − W/2) / F) を向いている（F は画素で表した焦点距離 = (W/2) / tan(hfov/2)）
// 境目の行 y は、仰角 atan((H/2 − y) / √(F² + (x − W/2)²)) + tilt に当たる
// az と hfov を総当たりで変え、tilt はずれの平均で決め、ずれ（画素）がいちばん小さいところを探す。
// 手前の木や建物で写真の稜線が乱れる列があるので、ずれの大きい 20% は数えない（刈り込み）

import { pickLabels, skyAt, type Panorama, type VisiblePeak } from "./panorama.js";
import type { Skyline } from "./skyline.js";

const DEG = Math.PI / 180;

export interface Fit {
  az: number;
  hfov: number;
  tilt: number;
  /** ずれ（画素、刈り込んだ RMS） */
  cost: number;
  /** 写真の稜線の上下のばらつき（画素）に比べて、どれだけ合っているか（1 が完全、0 以下は合っていない） */
  quality: number;
}

export interface MatchOptions {
  /** 画角が分かるとき（写真の情報の焦点距離から）。分からなければ 8°〜80° を探す */
  hfov?: number | null;
  /** 使う列の数 */
  columns?: number;
}

function cols(sk: Skyline, n: number): number[] {
  const xs: number[] = [];
  const step = Math.max(1, Math.floor(sk.width / n));
  for (let x = Math.floor(step / 2); x < sk.width; x += step) if (sk.conf[x] > 0.25) xs.push(x);
  return xs;
}

function evaluate(p: Panorama, sk: Skyline, xs: number[], az: number, hfov: number): Fit {
  const W = sk.width,
    H = sk.height;
  const F = W / 2 / Math.tan((hfov / 2) * DEG);
  const r = new Float64Array(xs.length);
  for (let k = 0; k < xs.length; k++) {
    const dx = xs[k] - W / 2;
    const a = az + Math.atan(dx / F) / DEG;
    const e = Math.atan((H / 2 - sk.y[xs[k]]) / Math.hypot(F, dx)) / DEG;
    r[k] = skyAt(p, a) - e; // 度
  }
  // 傾き＝ずれの中央値（外れに強い）。そのあと、ずれの小さい 80% で RMS
  const sorted = Float64Array.from(r).sort();
  const tilt = sorted[Math.floor(sorted.length / 2)];
  const res = Array.from(r, (v) => Math.abs(v - tilt) * DEG * F).sort((a, b) => a - b);
  const keep = res.slice(0, Math.max(3, Math.floor(res.length * 0.8)));
  const cost = Math.sqrt(keep.reduce((s, v) => s + v * v, 0) / keep.length);
  // 写真の稜線のばらつき（平らな稜線はどこにでも合ってしまうので、くらべる）
  const ys = xs.map((x) => sk.y[x]);
  const mean = ys.reduce((a, b) => a + b, 0) / ys.length;
  const spread = Math.sqrt(ys.reduce((s, v) => s + (v - mean) ** 2, 0) / ys.length);
  return { az: ((az % 360) + 360) % 360, hfov, tilt, cost, quality: 1 - cost / Math.max(2, spread) };
}

/** いちばん合う向き・画角・傾き。上位いくつか（方位が 3° 以上離れたもの）を返す */
export function match(p: Panorama, sk: Skyline, o: MatchOptions = {}): Fit[] {
  const xs = cols(sk, o.columns ?? 120);
  if (xs.length < 10) return [];
  const fovs = o.hfov ? [o.hfov * 0.9, o.hfov, o.hfov * 1.1] : Array.from({ length: 18 }, (_, i) => 8 * Math.pow(10, i / 17)); // 8°〜80°（対数で等間隔）
  const all: Fit[] = [];
  for (const f of fovs) {
    const azStep = Math.max(0.2, f / 60);
    for (let az = 0; az < 360; az += azStep) {
      const fit = evaluate(p, sk, xs, az, f);
      // 傾きが大きすぎるもの（±15° より上下）はありえない
      if (Math.abs(fit.tilt) <= 15) all.push(fit);
    }
  }
  all.sort((a, b) => a.cost - b.cost);
  // 上位を細かく合わせ直す
  const tops: Fit[] = [];
  for (const f of all) {
    if (tops.length >= 3) break;
    if (tops.some((t) => Math.abs(((f.az - t.az + 540) % 360) - 180) < 3)) continue;
    let best = f;
    for (const df of [0.94, 0.97, 1, 1.03, 1.06])
      for (let da = -1; da <= 1; da += 0.1) {
        const g = evaluate(p, sk, xs, f.az + da * (f.hfov / 60) * 2, f.hfov * df);
        if (Math.abs(g.tilt) <= 15 && g.cost < best.cost) best = g;
      }
    tops.push(best);
  }
  return tops;
}

export interface PlacedLabel extends VisiblePeak {
  /** 写真の上の位置（画素） */
  x: number;
  y: number;
}

/** 合わせた向きで、写真の中に入る山に名前を付ける */
export function placeLabels(fit: Fit, sk: { width: number; height: number }, vis: VisiblePeak[], max = 12): PlacedLabel[] {
  const W = sk.width,
    H = sk.height;
  const F = W / 2 / Math.tan((fit.hfov / 2) * DEG);
  const inFrame = vis.filter((v) => Math.abs(((v.az - fit.az + 540) % 360) - 180) < fit.hfov / 2 - 0.3);
  const minGap = (fit.hfov / W) * 60; // 横に 60 画素は空ける
  return pickLabels(inFrame, minGap, max).map((v) => {
    const da = (((v.az - fit.az + 540) % 360) - 180) * DEG;
    const x = W / 2 + F * Math.tan(da);
    const y = H / 2 - Math.tan((v.angle - fit.tilt) * DEG) * Math.hypot(F, x - W / 2);
    return { ...v, x, y };
  });
}

/** 写真の情報の焦点距離（35mm 判に直したもの）から、横の画角（度）。縦長の写真では、横は 35mm 判の短い辺（24mm） */
export const hfovFrom35mm = (f35: number, portrait = false) => (2 * Math.atan((portrait ? 24 : 36) / (2 * f35))) / DEG;
