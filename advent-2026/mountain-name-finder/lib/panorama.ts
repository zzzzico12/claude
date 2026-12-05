// 見ている場所から見える 360° の山並みを、標高データから計算する（画面と評価で同じものを使う）
//
// - 方位ごと（0.1° きざみ）に、近くから遠くへ（最大 200 km）地形をたどり、目から見上げる角度（仰角）を計算する
// - 地球の丸み：距離 d 先の地面は d²/(2R) だけ下がって見える。空気で光が少し曲がる分（大気差、係数 0.13）だけ、その下がりは小さくなる
// - 仰角が、それまでのいちばん高い角度を超えたところが「見えている地形」。超えるたびに区切り（Layer）を残すと、
//   手前の山・奥の山が重なった絵が描ける（遠いほど淡く）。いちばん上が空との境目（稜線）
// - 山頂は、その方位をその距離までたどったときに、手前の地形に隠れていなければ「見える」

export interface Dem {
  lat0: number;
  lat1: number;
  lon0: number;
  lon1: number;
  rows: number;
  cols: number;
  /** 1マスの大きさ（度） */
  step: number;
  /** 北から南へ1行ずつ、メートル */
  h: Int16Array;
}

export interface Peak {
  name: string;
  en?: string | null;
  lat: number;
  lon: number;
  ele: number;
  wd?: string | null;
  id: number;
}

export interface Options {
  /** 方位のきざみ（度） */
  azStep?: number;
  /** どこまで見るか（m） */
  maxDist?: number;
  /** 目の高さ（地面からの m） */
  eye?: number;
  /** 大気差の係数 */
  refraction?: number;
}

export interface Panorama {
  lat: number;
  lon: number;
  /** 目の高さ（海からの m） */
  eyeAlt: number;
  ground: number;
  azStep: number;
  n: number;
  /** 方位ごとの稜線の仰角（度） */
  sky: Float32Array;
  /** 稜線までの距離（m） */
  skyDist: Float32Array;
  /** 方位ごとに、見えている地形の区切り [下の仰角, 上の仰角, 距離 m, ...]（描くため） */
  layers: Float32Array[];
  maxDist: number;
}

export interface VisiblePeak extends Peak {
  az: number;
  /** 見上げる角度（度） */
  angle: number;
  dist: number;
  /** その方位の稜線との差（度）。0 に近いほど空との境目にある */
  belowSky: number;
}

const R = 6_371_000;
const DEG = Math.PI / 180;

/** 標高（m、双一次補間）。範囲の外は NaN */
export function heightAt(d: Dem, lat: number, lon: number): number {
  const y = (d.lat1 - lat) / d.step - 0.5,
    x = (lon - d.lon0) / d.step - 0.5;
  if (y < 0 || x < 0 || y > d.rows - 1 || x > d.cols - 1) return NaN;
  const y0 = Math.floor(y),
    x0 = Math.floor(x);
  const y1 = Math.min(y0 + 1, d.rows - 1),
    x1 = Math.min(x0 + 1, d.cols - 1);
  const fy = y - y0,
    fx = x - x0;
  const a = d.h[y0 * d.cols + x0],
    b = d.h[y0 * d.cols + x1],
    c = d.h[y1 * d.cols + x0],
    e = d.h[y1 * d.cols + x1];
  return (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + e * fx) * fy;
}

/** その点のまわり4マスのいちばん高い値（m） */
export function groundAt(d: Dem, lat: number, lon: number): number {
  const y = (d.lat1 - lat) / d.step - 0.5,
    x = (lon - d.lon0) / d.step - 0.5;
  if (y < 0 || x < 0 || y > d.rows - 1 || x > d.cols - 1) return 0;
  const y0 = Math.floor(y),
    x0 = Math.floor(x),
    y1 = Math.min(y0 + 1, d.rows - 1),
    x1 = Math.min(x0 + 1, d.cols - 1);
  return Math.max(d.h[y0 * d.cols + x0], d.h[y0 * d.cols + x1], d.h[y1 * d.cols + x0], d.h[y1 * d.cols + x1]);
}

/** 範囲の中か */
export const inside = (d: Dem, lat: number, lon: number) => lat > d.lat0 && lat < d.lat1 && lon > d.lon0 && lon < d.lon1;

/** 距離 dist 先で、地球の丸み（大気差を引いた分）でどれだけ下がるか（m） */
export const drop = (dist: number, k = 0.13) => ((dist * dist) / (2 * R)) * (1 - k);

/** 目から見た仰角（度） */
export const elevAngle = (h: number, eyeAlt: number, dist: number, k = 0.13) => Math.atan2(h - eyeAlt - drop(dist, k), dist) / DEG;

/** たどる距離の列：近くは細かく、遠くは粗く（遠くの1マスは小さく見えるので） */
function samples(maxDist: number): Float32Array {
  const out: number[] = [];
  let d = 40;
  while (d < maxDist) {
    out.push(d);
    d += Math.max(40, d * 0.0025);
  }
  return Float32Array.from(out);
}

export function panorama(dem: Dem, lat: number, lon: number, o: Options = {}): Panorama {
  const azStep = o.azStep ?? 0.1,
    maxDist = o.maxDist ?? 200_000,
    k = o.refraction ?? 0.13;
  // 地面：まわり4マスのいちばん高い値（ならした値だと、山頂で撮ったのに目が山頂より低くなり、すぐ前の斜面に隠される）
  const ground = Math.max(0, groundAt(dem, lat, lon));
  const eyeAlt = ground + (o.eye ?? 1.6);
  const n = Math.round(360 / azStep);
  const ds = samples(maxDist);
  const sky = new Float32Array(n).fill(-90),
    skyDist = new Float32Array(n);
  const layers: Float32Array[] = new Array(n);
  // 緯度・経度の 1 m あたり（この場所のまわりでは一定とみてよい。200 km 先でのずれは小さい）
  const mLat = 1 / 111_320,
    mLon = 1 / (111_320 * Math.cos(lat * DEG));
  const seg: number[] = [];
  for (let i = 0; i < n; i++) {
    const az = i * azStep * DEG;
    const sn = Math.sin(az),
      cs = Math.cos(az);
    let best = -90,
      bestD = 0;
    seg.length = 0;
    for (let j = 0; j < ds.length; j++) {
      const d = ds[j];
      const la = lat + cs * d * mLat,
        lo = lon + sn * d * mLon;
      const h = heightAt(dem, la, lo);
      if (Number.isNaN(h)) break; // 範囲の外
      const a = Math.atan2(h - eyeAlt - drop(d, k), d) / DEG;
      if (a > best) {
        // 見えている地形：前の高さから今の高さまで（距離 d）
        seg.push(best < -45 ? a - 0.5 : best, a, d);
        best = a;
        bestD = d;
      }
    }
    sky[i] = best;
    skyDist[i] = bestD;
    layers[i] = Float32Array.from(seg);
  }
  return { lat, lon, eyeAlt, ground, azStep, n, sky, skyDist, layers, maxDist };
}

/** 方位 az（度）の稜線の仰角（補間） */
export function skyAt(p: Panorama, az: number): number {
  const x = (((az % 360) + 360) % 360) / p.azStep;
  const i = Math.floor(x) % p.n,
    j = (i + 1) % p.n,
    f = x - Math.floor(x);
  return p.sky[i] * (1 - f) + p.sky[j] * f;
}

/** 2点の方位（度）と距離（m）。この場所のまわりの平らな近似ではなく、大円で */
export function azDist(lat1: number, lon1: number, lat2: number, lon2: number): { az: number; dist: number } {
  const p1 = lat1 * DEG,
    p2 = lat2 * DEG,
    dl = (lon2 - lon1) * DEG;
  const y = Math.sin(dl) * Math.cos(p2),
    x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl);
  const az = ((Math.atan2(y, x) / DEG) + 360) % 360;
  const a = Math.sin((p2 - p1) / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
  return { az, dist: 2 * R * Math.asin(Math.min(1, Math.sqrt(a))) };
}

/**
 * 見える山頂：その方位を山頂の手前までたどって、手前の地形が山頂より高く見えなければ見える
 * tolerance（度）：標高データが粗い（150〜185 m）ので、少しだけ（0.1°）隠れていても見えるとする
 */
export function visiblePeaks(dem: Dem, p: Panorama, peaks: Peak[], o: Options & { tolerance?: number; minDist?: number } = {}): VisiblePeak[] {
  const k = o.refraction ?? 0.13,
    tol = o.tolerance ?? 0.1,
    minDist = o.minDist ?? 500;
  const out: VisiblePeak[] = [];
  const mLat = 1 / 111_320,
    mLon = 1 / (111_320 * Math.cos(p.lat * DEG));
  for (const pk of peaks) {
    const { az, dist } = azDist(p.lat, p.lon, pk.lat, pk.lon);
    if (dist < minDist || dist > p.maxDist) continue;
    const angle = elevAngle(pk.ele, p.eyeAlt, dist, k);
    const sky = skyAt(p, az);
    if (angle < sky - 2) continue; // 稜線よりずっと下：まず隠れている（たどらずに捨てる）
    // 手前をたどる
    const sn = Math.sin(az * DEG),
      cs = Math.cos(az * DEG);
    let blocked = false;
    // 山頂から 1 km（遠い山はその距離の 10%）以内は、その山自身の斜面・火口の縁なので、隠れたとはみなさない
    // （標高データを 2×2 の最大値で縮めているので、山頂の手前の肩が少し高く出る。浅間山・男体山で、評価で分かった）
    const until = dist - Math.max(1000, dist * 0.1);
    for (let d = 40; d < until; d += Math.max(40, d * 0.0025)) {
      const h = heightAt(dem, p.lat + cs * d * mLat, p.lon + sn * d * mLon);
      if (Number.isNaN(h)) break;
      if (Math.atan2(h - p.eyeAlt - drop(d, k), d) / DEG > angle + tol) {
        blocked = true;
        break;
      }
    }
    if (!blocked) out.push({ ...pk, az, angle, dist, belowSky: sky - angle });
  }
  return out;
}

/** 名前を付ける山を選ぶ：目立つもの（稜線に近い・Wikidata がある・高い・近い）を先に、横に詰まりすぎないように */
export function pickLabels(vis: VisiblePeak[], minGapDeg = 1.2, max = 40): VisiblePeak[] {
  const score = (v: VisiblePeak) => (v.wd ? 2 : 0) + v.ele / 1000 - Math.max(0, v.belowSky) * 2 - v.dist / 100_000;
  const sorted = [...vis].sort((a, b) => score(b) - score(a));
  const out: VisiblePeak[] = [];
  for (const v of sorted) {
    if (out.length >= max) break;
    if (out.some((o) => Math.abs(((v.az - o.az + 540) % 360) - 180) < minGapDeg)) continue;
    out.push(v);
  }
  return out.sort((a, b) => a.az - b.az);
}
