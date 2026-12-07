// その山の山頂が見える場所（画面と評価で同じものを使う）
//
// 「場所 P から山頂が見えるか」は、「山頂から P の目（地面 + 1.6 m）が見えるか」と同じ（間の地形が、2点を結ぶ線より下にあるか）。
// そこで、山頂から放射状に線を引き、それぞれ遠くへたどる。山頂から見た仰角（地球の丸み・大気差を入れる）が、
// それまでの地形のいちばん高い仰角以上なら、そこの目から山頂が見える。標高データの1マスごとに「見える」を記録する。
//
// 決まり：
// - 山頂のまわり 3 km（遠い場所からはその距離の 10%）は、その山自身の肩・外側の山（外輪山）なので、隠したことにしない。
//   つまり「山頂が見える」ではなく「その山の頂上付近が見える」。小諸から見える浅間山は、手前の前掛山（山頂から 1.5 km）で
//   本当の山頂が隠れるが、写真には「浅間山」として写る（評価で分かった、2026-12-06）。
//   360° の山並み（lib/panorama.ts の visiblePeaks）は山頂の位置に名前を付けるので 1 km のまま
// - 360° の山並みの「0.1° までは隠れていても見える」は入れない。山頂から測った 0.1° は、見る人の近くの尾根では
//   高さにして大きすぎる（100 km 先なら 175 m）。かわりに tolerance（既定 0）で調べられるようにしておく

import { drop, groundAt, heightAt, type Dem } from "./panorama.js";

export interface Viewshed {
  /** 標高データと同じマス目。1 = 山頂が見える */
  vis: Uint8Array;
  rows: number;
  cols: number;
  /** 陸（標高 0 m より上）で、見えるマスの数・陸のマスの数（海は数えない） */
  visible: number;
  total: number;
  /** 見えるところでいちばん遠い場所 */
  farthest: { lat: number; lon: number; dist: number } | null;
  /** 山頂の目の高さ（m） */
  summit: number;
  ms: number;
}

export interface ViewshedOptions {
  /** 見る人の目の高さ（地面から m） */
  eye?: number;
  refraction?: number;
  tolerance?: number;
  /** 山頂からこの距離（m）までは、その山自身の肩・外輪山として、隠したことにしない（既定 3000。遠い場所からは距離の 10%） */
  selfRadius?: number;
}

const DEG = Math.PI / 180;

export function viewshed(dem: Dem, peak: { lat: number; lon: number; ele: number }, o: ViewshedOptions = {}): Viewshed {
  const t0 = performance.now();
  const eye = o.eye ?? 1.6,
    k = o.refraction ?? 0.13,
    tol = (o.tolerance ?? 0) * DEG,
    self = o.selfRadius ?? 3000;
  const { rows, cols, step } = dem;
  const vis = new Uint8Array(rows * cols);
  // 山頂の高さ：OpenStreetMap の標高と、標高データのまわり4マスの高いほう（山頂より周りが高く出ると、すぐ横の肩に隠される）
  const summit = Math.max(peak.ele, groundAt(dem, peak.lat, peak.lon));
  const mLat = 111_320,
    mLon = 111_320 * Math.cos(peak.lat * DEG);
  // いちばん遠い角までの距離と、たどるきざみ（1マスの半分くらい）
  const corners = [
    [dem.lat0, dem.lon0],
    [dem.lat0, dem.lon1],
    [dem.lat1, dem.lon0],
    [dem.lat1, dem.lon1],
  ];
  const maxDist = Math.max(...corners.map(([la, lo]) => Math.hypot((la - peak.lat) * mLat, (lo - peak.lon) * mLon)));
  const cell = step * mLon; // 東西の1マス（短いほう）
  const ds = Math.max(40, cell * 0.6);
  // 線の本数：いちばん遠いところで、線と線の間が1マスくらい
  const nRays = Math.ceil((2 * Math.PI * maxDist) / cell);
  const nS = Math.ceil(maxDist / ds);
  // 仰角を、距離の順にためる（窓の最大を取るため）
  const ang = new Float64Array(nS);
  const dq = new Int32Array(nS); // 単調な待ち行列（窓の中の最大）
  let farthest: Viewshed["farthest"] = null;
  for (let r = 0; r < nRays; r++) {
    const az = (r / nRays) * 2 * Math.PI;
    const sn = Math.sin(az),
      cs = Math.cos(az);
    let head = 0,
      tail = 0,
      lo = 0;
    for (let j = 0; j < nS; j++) {
      const d = (j + 1) * ds;
      // 経度 1° の長さは緯度で変わる（遠くまでたどるので、その場所の緯度で）
      const lat = peak.lat + (cs * d) / mLat,
        lon = peak.lon + (sn * d) / (mLat * Math.cos(((peak.lat + lat) / 2) * DEG));
      const y = Math.floor((dem.lat1 - lat) / step),
        x = Math.floor((lon - dem.lon0) / step);
      if (y < 0 || x < 0 || y >= rows || x >= cols) break;
      const h = heightAt(dem, lat, lon);
      if (Number.isNaN(h)) break;
      // 見る人の目：そのマスの標高 + 目の高さ
      const hc = dem.h[y * cols + x];
      const aEye = Math.atan2(hc + eye - summit - drop(d, k), d);
      // 窓：山頂から max(1 km, 距離の 10%) より先、ここより手前の地形
      const from = Math.max(self, d * 0.1);
      while (lo < j && (lo + 1) * ds < from) {
        if (head < tail && dq[head] === lo) head++;
        lo++;
      }
      const block = head < tail ? ang[dq[head]] : -Infinity;
      if (aEye + tol >= block || d < self) {
        const i = y * cols + x;
        if (!vis[i]) {
          vis[i] = 1;
          if (hc > 0 && (!farthest || d > farthest.dist)) farthest = { lat, lon, dist: d };
        }
      }
      // この点の地形を窓に入れる
      const a = Math.atan2(h - summit - drop(d, k), d);
      ang[j] = a;
      if (d >= self) {
        while (head < tail && ang[dq[tail - 1]] <= a) tail--;
        dq[tail++] = j;
      }
    }
  }
  let visible = 0,
    total = 0;
  for (let i = 0; i < vis.length; i++)
    if (dem.h[i] > 0) {
      total++;
      visible += vis[i];
    }
  return { vis, rows, cols, visible, total, farthest, summit, ms: performance.now() - t0 };
}

/** その場所のマスで、山頂が見えるか */
export function visibleAt(dem: Dem, v: Viewshed, lat: number, lon: number): boolean | null {
  const y = Math.floor((dem.lat1 - lat) / dem.step),
    x = Math.floor((lon - dem.lon0) / dem.step);
  if (y < 0 || x < 0 || y >= v.rows || x >= v.cols) return null;
  return v.vis[y * v.cols + x] === 1;
}
