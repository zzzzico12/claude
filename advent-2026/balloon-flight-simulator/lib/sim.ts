// 気球の軌跡の計算（画面・API・評価で同じものを使う）
//
// - 上がる：決まった速さ（m/s）で、割れる高さまで
// - 落ちる：パラシュート。地上付近の速さを決め、上空では空気が薄いぶん速く落ちる（速さ ∝ 1/√空気の密度）
// - 横：その場所・高さ・時刻の風にそのまま流される。10 秒ごとに、2次のルンゲ・クッタ（半歩先の風も使う）
// - 着地：海面まで計算したあと、落ちる途中の点の地面の高さを調べ、地面に着いたところで止める

import { WindField } from "./wind.js";

export interface Balloon {
  /** 上がる速さ（m/s） */
  ascent: number;
  /** 割れる高さ（海からの m） */
  burst: number;
  /** 地上付近で落ちる速さ（m/s） */
  descent: number;
}

/** 気象観測の気球（SondeHub の観測所 904 か所の中央値：上昇 5.2 m/s・破裂 29,100 m・落下 6 m/s。キリのよい値に） */
export const WEATHER_BALLOON: Balloon = { ascent: 5, burst: 30_000, descent: 6 };

export interface Pt {
  /** 時刻（ミリ秒） */
  t: number;
  lat: number;
  lon: number;
  /** 海からの高さ（m） */
  alt: number;
  /** 横に流される速さ（m/s） */
  speed: number;
  up: boolean;
}

export interface Flight {
  pts: Pt[];
  launch: Pt;
  burst: Pt;
  landing: Pt;
  /** 横に流された速さがいちばん大きかったところ */
  fastest: Pt;
  /** 風のデータを取った回数 */
  requests: number;
}

const M_PER_DEG = (6_371_000 * Math.PI) / 180;

/** 国際標準大気での、海面に対する空気の密度の比 */
export function densityRatio(h: number): number {
  if (h < 11_000) return Math.pow(1 - h / 44_330.8, 4.2559);
  // 11 km より上は気温がほぼ一定とみて指数で減る
  return 0.29708 * Math.exp(-(h - 11_000) / 6341.6);
}

export const descentRate = (b: Balloon, h: number) => b.descent / Math.sqrt(densityRatio(Math.max(0, h)));

export interface SimOptions {
  /** 何秒ごとに計算するか */
  dt?: number;
  /** 地面の高さ（落ちた場所を決めるため）。なければ海面で止める */
  ground?: (lats: number[], lons: number[]) => Promise<number[]>;
  /** 何時間までで打ち切るか */
  maxHours?: number;
  /** 途中の進み具合（0〜1） */
  onProgress?: (f: number) => void;
}

export async function simulate(field: WindField, start: { lat: number; lon: number; alt: number; t: number }, b: Balloon, o: SimOptions = {}): Promise<Flight> {
  const dt = o.dt ?? 10;
  const tEnd = start.t + (o.maxHours ?? 8) * 3600_000;
  let { lat, lon, alt, t } = start;
  let up = alt < b.burst;
  const pts: Pt[] = [];
  const wind = async (la: number, lo: number, h: number, tt: number): Promise<[number, number]> => {
    let w = field.sample(la, lo, h, tt);
    if (!w) {
      await field.ensure(la, lo);
      w = field.sample(la, lo, h, tt);
    }
    if (!w) throw new Error("風のデータがありません");
    return w;
  };
  const vz = (h: number, isUp: boolean) => (isUp ? b.ascent : -descentRate(b, h));
  const total = (b.burst - alt) / b.ascent + b.burst / b.descent / 1.5;
  let w0 = await wind(lat, lon, alt, t);
  pts.push({ t, lat, lon, alt, speed: Math.hypot(...w0), up });
  while (t < tEnd) {
    // 半歩先の位置・高さの風を使う（2次のルンゲ・クッタ）
    const v1 = vz(alt, up);
    const mLon = M_PER_DEG * Math.cos((lat * Math.PI) / 180);
    const midLat = lat + (w0[1] * dt) / 2 / M_PER_DEG,
      midLon = lon + (w0[0] * dt) / 2 / mLon,
      midAlt = alt + (v1 * dt) / 2;
    const wm = await wind(midLat, midLon, midAlt, t + (dt * 1000) / 2);
    const v2 = vz(midAlt, up);
    lat += (wm[1] * dt) / M_PER_DEG;
    lon += (wm[0] * dt) / mLon;
    alt += v2 * dt;
    t += dt * 1000;
    if (up && alt >= b.burst) {
      alt = b.burst;
      up = false;
    }
    w0 = await wind(lat, lon, Math.max(0, alt), t);
    pts.push({ t, lat, lon, alt, speed: Math.hypot(...w0), up });
    if (!up && alt <= 0) break;
    if (o.onProgress && pts.length % 30 === 0) o.onProgress(Math.min(0.99, (t - start.t) / 1000 / total));
  }
  // 着地：落ちる途中（6,000 m より下）の点の地面の高さを調べ、地面に着いたところで止める
  let end = pts.length - 1;
  if (o.ground) {
    const idx: number[] = [];
    for (let k = 0; k < pts.length; k++) if (!pts[k].up && pts[k].alt < 6000) idx.push(k);
    const pick = idx.filter((_, n) => n % Math.max(1, Math.ceil(idx.length / 300)) === 0 || n === idx.length - 1);
    if (pick.length) {
      const g = await o.ground(
        pick.map((k) => pts[k].lat),
        pick.map((k) => pts[k].lon),
      );
      for (let n = 0; n < pick.length; n++)
        if (pts[pick[n]].alt <= g[n]) {
          end = pick[n];
          pts[end] = { ...pts[end], alt: g[n] };
          break;
        }
    }
  }
  pts.length = end + 1;
  if (pts[end].alt < 0) pts[end] = { ...pts[end], alt: 0 };
  const burstPt = pts.reduce((m, p) => (p.alt > m.alt ? p : m), pts[0]);
  const fastest = pts.reduce((m, p) => (p.speed > m.speed ? p : m), pts[0]);
  o.onProgress?.(1);
  return { pts, launch: pts[0], burst: burstPt, landing: pts[end], fastest, requests: field.requests };
}

// ---------- ここに落としたい：どこから放せばよいか ----------
//
// 1. 時間を巻き戻す：落ちる時刻（今 ＋ 上がる時間 ＋ 落ちる時間）に狙った場所にいたとして、風を逆向きにたどる。
//    高さも逆に：パラシュートで落ちる速さで割れる高さまで上がり、そこから上がる速さで下がる。放す時刻（今）まで戻ったところが、放す場所の候補
// 2. 確かめて直す：候補から普通に飛ばし、落ちた場所と狙った場所のずれだけ、放す場所をずらして飛ばし直す（ずれが 300 m より小さくなるか、4 回まで）
//    （放す場所の地面の高さで飛ぶ時間が少し変わる・着地の高さが違う、などの分を、この繰り返しで吸収する）

export interface Aim {
  /** 最後に飛ばし直した軌跡（放す場所 = flight.launch） */
  flight: Flight;
  /** 巻き戻した軌跡（落ちる場所 → 放す場所。地図に薄く描く） */
  back: { lat: number; lon: number; alt: number }[];
  /** 狙った場所とのずれ（m） */
  miss: number;
  /** 飛ばし直した回数 */
  tries: number;
}

/** 落ちる時間（秒）：割れる高さから地面 g まで（上空ほど速く落ちるので、少しずつ足す） */
function fallSeconds(b: Balloon, g: number): number {
  let s = 0;
  for (let h = b.burst; h > g; h -= 50) s += Math.min(50, h - g) / descentRate(b, h);
  return s;
}

export async function aim(
  field: WindField,
  target: { lat: number; lon: number },
  t0: number,
  b: Balloon,
  o: SimOptions & { ground: (lats: number[], lons: number[]) => Promise<number[]> },
): Promise<Aim> {
  const dt = o.dt ?? 10;
  const [gT] = await o.ground([target.lat], [target.lon]);
  const tLand = t0 + (b.burst / b.ascent + fallSeconds(b, gT)) * 1000;
  const wind = async (la: number, lo: number, h: number, tt: number): Promise<[number, number]> => {
    let w = field.sample(la, lo, h, tt);
    if (!w) {
      await field.ensure(la, lo);
      w = field.sample(la, lo, h, tt);
    }
    if (!w) throw new Error("風のデータがありません");
    return w;
  };
  // 1. 巻き戻す（時間を -dt ずつ。風の向きはそのままで、位置は逆に動かす）
  let { lat, lon } = target;
  let alt = gT,
    t = tLand,
    falling = true; // 巻き戻しの最初は「落ちていた」区間
  const back: Aim["back"] = [{ lat, lon, alt }];
  while (t > t0) {
    const step = Math.min(dt, (t - t0) / 1000);
    const vz = (h: number) => (falling ? descentRate(b, h) : -b.ascent); // 巻き戻すと、落下は上がり、上昇は下がり
    const w1 = await wind(lat, lon, alt, t);
    const mLon = M_PER_DEG * Math.cos((lat * Math.PI) / 180);
    const midLat = lat - (w1[1] * step) / 2 / M_PER_DEG,
      midLon = lon - (w1[0] * step) / 2 / mLon,
      midAlt = alt + (vz(alt) * step) / 2;
    const wm = await wind(midLat, midLon, Math.max(0, midAlt), t - (step * 1000) / 2);
    lat -= (wm[1] * step) / M_PER_DEG;
    lon -= (wm[0] * step) / mLon;
    alt += vz(midAlt) * step;
    t -= step * 1000;
    if (falling && alt >= b.burst) {
      alt = b.burst;
      falling = false;
    }
    back.push({ lat, lon, alt: Math.max(0, alt) });
    if (o.onProgress && back.length % 30 === 0) o.onProgress(Math.min(0.5, (0.5 * (tLand - t)) / (tLand - t0)));
  }
  // 2. 確かめて直す
  let launch = { lat, lon };
  let best: { flight: Flight; miss: number } | null = null;
  let tries = 0;
  for (; tries < 4; ) {
    const [g] = await o.ground([launch.lat], [launch.lon]);
    const f = await simulate(field, { ...launch, alt: g, t: t0 }, b, { dt, ground: o.ground });
    tries++;
    const miss = distAz(f.landing.lat, f.landing.lon, target.lat, target.lon).dist;
    if (!best || miss < best.miss) best = { flight: f, miss };
    o.onProgress?.(0.5 + tries * 0.12);
    if (miss < 300) break;
    // ずれた分だけ、放す場所を逆にずらす
    launch = { lat: launch.lat + (target.lat - f.landing.lat), lon: launch.lon + (target.lon - f.landing.lon) };
  }
  o.onProgress?.(1);
  return { flight: best!.flight, back, miss: best!.miss, tries };
}

/** 2点の距離（m）と方位（度） */
export function distAz(lat1: number, lon1: number, lat2: number, lon2: number): { dist: number; az: number } {
  const D = Math.PI / 180;
  const p1 = lat1 * D,
    p2 = lat2 * D,
    dl = (lon2 - lon1) * D;
  const a = Math.sin((p2 - p1) / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
  const y = Math.sin(dl) * Math.cos(p2),
    x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl);
  return { dist: 2 * 6_371_000 * Math.asin(Math.min(1, Math.sqrt(a))), az: ((Math.atan2(y, x) / D) + 360) % 360 };
}

const DIRS = ["北", "北北東", "北東", "東北東", "東", "東南東", "南東", "南南東", "南", "南南西", "南西", "西南西", "西", "西北西", "北西", "北北西"];
export const dirJa = (az: number) => DIRS[Math.round(az / 22.5) % 16];
