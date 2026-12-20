// データの形（scripts/fetch.py・solve.py・weather.py が作る public/data/*.json）と、ある時刻のソリの位置などを引く関数
// 時刻は「12/24 0:00 UTC からの分」

export interface Stop {
  id: number;
  lat: number;
  lon: number;
  pop: number;
  /** 配る子どもの数（人口 × 国の 0〜14 歳の割合） */
  children: number;
  iso3: string;
  /** 国の名前（日本語） */
  country: string;
  /** マス目のいちばん大きい都市（日本語名があればそれ）。なければ null */
  name: string | null;
  tz: string;
  utcOffset: number;
  /** 配ってよい時間（現地の 12/24 22:00〜12/25 6:00）。12/24 0:00 UTC からの分 */
  open: number;
  close: number;
  /** まとめた近くのマス目の数 */
  merged: number;
}

export interface StopsFile {
  meta: { year: number; epoch: string; stopDeg: number; children: number; population: number; worldChildShare: number; noShareCountries: string[]; fetched: string; population_source?: string };
  stops: Stop[];
}

export interface Run {
  /** 寄る順（地点の添字） */
  order: number[];
  /** 各地点で配った時刻（早く着いたら枠が開くまで待ったあと） */
  arrive: number[];
  km: number;
  /** 夜のうち（枠の中）に配れなかった地点 */
  late: number[];
  /** 北極を出た時刻・戻った時刻 */
  depart: number;
  back: number;
  waitMin: number;
  /** 最適化で落とした地点（夜のうちに回りきれないとき） */
  dropped?: number[];
}

export interface RouteFile {
  /** ソリの速さ（時速 km） */
  speed: number;
  seconds: number;
  solver: string;
  optimized: Run;
  greedy: Run;
  eastToWest: Run;
}

export interface WeatherFile {
  meta: { source: string; fetched: string; hours: number };
  /** 地点ごとの 12/24 0:00 UTC から 1 時間ごとの予報 */
  stops: { code: (number | null)[]; temp: (number | null)[]; snow: (number | null)[]; precip: (number | null)[]; cloud: (number | null)[] }[];
}

const R_EARTH = 6371;
const rad = (d: number) => (d * Math.PI) / 180;
const deg = (r: number) => (r * 180) / Math.PI;

export function gcKm(a: [number, number], b: [number, number]): number {
  const [la1, lo1, la2, lo2] = [rad(a[0]), rad(a[1]), rad(b[0]), rad(b[1])];
  const c = Math.sin(la1) * Math.sin(la2) + Math.cos(la1) * Math.cos(la2) * Math.cos(lo1 - lo2);
  return R_EARTH * Math.acos(Math.max(-1, Math.min(1, c)));
}

/** 大圏コースの途中の点（f = 0〜1） */
export function slerp(a: [number, number], b: [number, number], f: number): [number, number] {
  const v = (p: [number, number]) => [Math.cos(rad(p[0])) * Math.cos(rad(p[1])), Math.cos(rad(p[0])) * Math.sin(rad(p[1])), Math.sin(rad(p[0]))];
  const p = v(a),
    q = v(b);
  const dot = Math.max(-1, Math.min(1, p[0] * q[0] + p[1] * q[1] + p[2] * q[2]));
  const w = Math.acos(dot);
  if (w < 1e-9) return a;
  const s1 = Math.sin((1 - f) * w) / Math.sin(w),
    s2 = Math.sin(f * w) / Math.sin(w);
  const x = s1 * p[0] + s2 * q[0],
    y = s1 * p[1] + s2 * q[1],
    z = s1 * p[2] + s2 * q[2];
  return [deg(Math.atan2(z, Math.hypot(x, y))), deg(Math.atan2(y, x))];
}

export const POLE: [number, number] = [90, 0];

export interface Leg {
  /** 行き先の地点の添字（北極に戻る最後の区間は -1） */
  stop: number;
  from: [number, number];
  to: [number, number];
  km: number;
  /** 前の地点を出た時刻・行き先に着いた時刻・配った時刻（着いて枠が開くまで待ったあと） */
  t0: number;
  t1: number;
  deliver: number;
}

/** 寄る順と配った時刻から、区間ごとの時刻を作る。前の地点で配ったらすぐ出て、着いて枠が開いていなければ待つ */
export function timeline(run: Run, stops: Stop[], speed: number): Leg[] {
  const kmpm = speed / 60;
  const legs: Leg[] = [];
  let pos = POLE,
    t = run.depart;
  run.order.forEach((i, k) => {
    const to: [number, number] = [stops[i].lat, stops[i].lon];
    const km = gcKm(pos, to);
    legs.push({ stop: i, from: pos, to, km, t0: t, t1: t + km / kmpm, deliver: run.arrive[k] });
    pos = to;
    t = run.arrive[k];
  });
  const km = gcKm(pos, POLE);
  legs.push({ stop: -1, from: pos, to: POLE, km, t0: t, t1: t + km / kmpm, deliver: t + km / kmpm });
  return legs;
}

/** 時刻 T に、何区間目にいるか（T より前に始まった最後の区間。始まる前は -1） */
export function legAt(legs: Leg[], T: number): number {
  let lo = 0,
    hi = legs.length;
  while (lo < hi) {
    const m = (lo + hi) >> 1;
    if (legs[m].t0 <= T) lo = m + 1;
    else hi = m;
  }
  return lo - 1;
}

/** 時刻 T のソリの位置と、飛んでいるか・待っているか */
export function sleighAt(legs: Leg[], T: number): { pos: [number, number]; leg: number; state: "pole" | "flying" | "waiting" | "home" } {
  const k = legAt(legs, T);
  if (k < 0) return { pos: POLE, leg: -1, state: "pole" };
  const l = legs[k];
  if (T >= l.t1) return { pos: l.to, leg: k, state: l.stop < 0 ? "home" : "waiting" };
  const f = (T - l.t0) / Math.max(1e-9, l.t1 - l.t0);
  return { pos: slerp(l.from, l.to, f), leg: k, state: "flying" };
}

/** 現地の時刻（例「22:14」）と日付（「24日」） */
export function localClock(stop: Stop, minute: number, year: number): { time: string; day: string } {
  const d = new Date(Date.UTC(year, 11, 24) + minute * 60_000);
  const f = new Intl.DateTimeFormat("ja-JP", { timeZone: stop.tz, hour: "2-digit", minute: "2-digit", day: "numeric", hourCycle: "h23" });
  const parts = Object.fromEntries(f.formatToParts(d).map((p) => [p.type, p.value]));
  return { time: `${parts.hour}:${parts.minute}`, day: `${parts.day}日` };
}

/** 地点の呼び名：都市の名前（なければ国の名前） */
export const placeName = (s: Stop) => s.name ?? s.country;

/** 時刻（分）の 1 時間ごとの予報の添字 */
export const hourIndex = (minute: number) => Math.max(0, Math.min(47, Math.floor(minute / 60)));

/** 人数の表し方（例：1.23億人・4,560万人・8,900人） */
export function people(n: number): string {
  if (n >= 1e8) return `${(n / 1e8).toFixed(2)}億人`;
  if (n >= 1e4) return `${Math.round(n / 1e4).toLocaleString("ja-JP")}万人`;
  return `${Math.round(n).toLocaleString("ja-JP")}人`;
}
