// 決勝のデータ（scripts/fetch.py が作る public/data/<レース>.json）と、ある時刻の状態を引く関数
// 時刻はスタート（1 周目の始まり）を 0 とした秒

export interface DriverInfo {
  num: number;
  code: string;
  name: string;
  team: string;
  color: string;
  finish: number | null;
  status: string;
  gapToLeader: number | string | null;
}

export interface Race {
  id: string;
  title: string;
  note: string;
  circuit: string;
  date: string;
  laps: number;
  step: number;
  frameStart: number;
  frames: number;
  track: [number, number][];
  drivers: DriverInfo[];
  cars: { num: number; x: (number | null)[]; y: (number | null)[] }[];
  /** [時刻, 番号, 順位] */
  position: [number, number, number][];
  /** [時刻, 番号, 1 位との差, 前との差]（周回遅れは "+1 LAP" のような文字列） */
  intervals: [number, number, number | string | null, number | string | null][];
  /** [番号, 周, 始まりの時刻, 周回タイム, ピットから出た周か] */
  lapsData: [number, number, number | null, number | null, boolean][];
  /** [時刻, 番号, 周, ピットレーンにいた秒数] */
  pits: [number, number, number | null, number | null][];
  /** [時刻, 周, 種類, 旗, 対象の番号, 文] */
  raceControl: [number, number | null, string | null, string | null, number | null, string][];
  /** [時刻, 雨（0/1）, 気温, 路面温度] */
  weather: [number, number | null, number | null, number | null][];
  source: { openf1: string; fetched: string };
}

/** 差分で詰めた位置をもどす。データがないところは NaN */
export function decodeCars(race: Race): Map<number, { x: Float32Array; y: Float32Array }> {
  const out = new Map<number, { x: Float32Array; y: Float32Array }>();
  for (const c of race.cars) {
    const dec = (v: (number | null)[]) => {
      const a = new Float32Array(v.length);
      let prev: number | null = null;
      v.forEach((d, i) => {
        if (d == null) {
          a[i] = NaN;
          prev = null;
        } else {
          prev = prev == null ? d : prev + d;
          a[i] = prev;
        }
      });
      return a;
    };
    out.set(c.num, { x: dec(c.x), y: dec(c.y) });
  }
  return out;
}

/** 時刻 t の位置（前後の格子の間を直線で補間）。データがなければ null */
export function carAt(race: Race, car: { x: Float32Array; y: Float32Array }, t: number): [number, number] | null {
  const f = (t - race.frameStart) / race.step;
  const i = Math.floor(f);
  if (i < 0 || i + 1 >= car.x.length) return null;
  const u = f - i;
  const x0 = car.x[i],
    x1 = car.x[i + 1];
  if (Number.isNaN(x0) || Number.isNaN(x1)) return Number.isNaN(x0) ? null : [x0, car.y[i]];
  return [x0 + (x1 - x0) * u, car.y[i] + (car.y[i + 1] - car.y[i]) * u];
}

/** 時刻の順に並んだ列から、t 以前で最後のものの添字（なければ -1） */
export function lastIndexAtOrBefore<T>(rows: T[], t: number, time: (r: T) => number): number {
  let lo = 0,
    hi = rows.length;
  while (lo < hi) {
    const m = (lo + hi) >> 1;
    if (time(rows[m]) <= t) lo = m + 1;
    else hi = m;
  }
  return lo - 1;
}

/** ドライバーごとの、時刻の順に並んだ値の列。valueAt で時刻 t の値を引く */
export class Series<V> {
  private by = new Map<number, { t: number[]; v: V[] }>();
  constructor(rows: Iterable<[number, number, V]>) {
    for (const [t, num, v] of rows) {
      let s = this.by.get(num);
      if (!s) this.by.set(num, (s = { t: [], v: [] }));
      s.t.push(t);
      s.v.push(v);
    }
  }
  valueAt(num: number, t: number): V | undefined {
    const s = this.by.get(num);
    if (!s) return undefined;
    const i = lastIndexAtOrBefore(s.t, t, (x) => x);
    return i < 0 ? undefined : s.v[i];
  }
  /** その時刻までに最後に変わった時刻 */
  timeAt(num: number, t: number): number | undefined {
    const s = this.by.get(num);
    if (!s) return undefined;
    const i = lastIndexAtOrBefore(s.t, t, (x) => x);
    return i < 0 ? undefined : s.t[i];
  }
  get nums() {
    return [...this.by.keys()];
  }
}

export interface RaceIndex {
  race: Race;
  pos: Series<number>;
  gap: Series<number | string | null>;
  interval: Series<number | string | null>;
  /** 番号 → 周ごとの始まりの時刻（添字 0 が 1 周目） */
  lapStart: Map<number, (number | null)[]>;
  byNum: Map<number, DriverInfo>;
}

export function indexRace(race: Race): RaceIndex {
  const lapStart = new Map<number, (number | null)[]>();
  for (const [num, lap, t] of race.lapsData) {
    const a = lapStart.get(num) ?? [];
    a[lap - 1] = lap === 1 ? 0 : t;
    lapStart.set(num, a);
  }
  return {
    race,
    pos: new Series(race.position.map(([t, n, p]) => [t, n, p] as [number, number, number])),
    gap: new Series(race.intervals.map(([t, n, g]) => [t, n, g] as [number, number, number | string | null])),
    interval: new Series(race.intervals.map(([t, n, , i]) => [t, n, i] as [number, number, number | string | null])),
    lapStart,
    byNum: new Map(race.drivers.map((d) => [d.num, d])),
  };
}

/** 時刻 t にそのドライバーが何周目を走っているか（1 から。スタート前は 0） */
export function lapOf(ix: RaceIndex, num: number, t: number): number {
  const a = ix.lapStart.get(num);
  if (!a || t < 0) return 0;
  let lap = 0;
  a.forEach((s, i) => {
    if (s != null && s <= t) lap = i + 1;
  });
  return lap;
}

/** 時刻 t の先頭の周（トップの車の周） */
export function leaderLap(ix: RaceIndex, t: number): number {
  const order = orderAt(ix, t);
  return order.length ? Math.min(lapOf(ix, order[0], t), ix.race.laps) : 0;
}

/** 時刻 t の順位の並び（番号の列） */
export function orderAt(ix: RaceIndex, t: number): number[] {
  return ix.pos.nums
    .map((n) => [n, ix.pos.valueAt(n, t)] as const)
    .filter((x): x is readonly [number, number] => x[1] != null)
    .sort((a, b) => a[1] - b[1])
    .map((x) => x[0]);
}

export type Flag = "GREEN" | "YELLOW" | "SC" | "VSC" | "RED" | "CHEQUERED";

/** 時刻 t のコース全体の状態（SC・VSC・赤旗・チェッカー）。レースコントロールの文から決める
 *  - SC は「SAFETY CAR DEPLOYED」から「TRACK CLEAR」（グリーンに戻った）まで。VSC は「ENDING」まで
 *  - 赤旗のあとは「TRACK CLEAR」か「ROLLING START」「STANDING START」で戻す */
export function flagAt(race: Race, t: number): Flag {
  let f: Flag = "GREEN";
  for (const [rt, , , flag, , msg] of race.raceControl) {
    if (rt > t) break;
    if (msg.startsWith("VIRTUAL SAFETY CAR DEPLOYED")) f = "VSC";
    else if (msg.startsWith("VIRTUAL SAFETY CAR ENDING")) f = f === "VSC" ? "GREEN" : f;
    else if (msg.startsWith("SAFETY CAR DEPLOYED")) f = "SC";
    else if (flag === "RED") f = "RED";
    else if (flag === "CHEQUERED") f = "CHEQUERED";
    else if (msg === "TRACK CLEAR" || /^(ROLLING|STANDING) START$/.test(msg)) f = f === "CHEQUERED" ? f : "GREEN";
  }
  return f;
}

/** 時刻 t に雨が降っているか（天気の記録の最後の値） */
export function rainAt(race: Race, t: number): boolean {
  const i = lastIndexAtOrBefore(race.weather, t, (w) => w[0]);
  return i >= 0 && race.weather[i][1] === 1;
}

/** 秒を「1:23:45」「12:34」の形に */
export function fmtClock(t: number): string {
  const s = Math.max(0, Math.floor(t));
  const h = Math.floor(s / 3600),
    m = Math.floor((s % 3600) / 60),
    ss = s % 60;
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(ss).padStart(2, "0")}` : `${m}:${String(ss).padStart(2, "0")}`;
}

/** 点からコースの線（track）までのいちばん近い距離（m） */
export function trackDistance(race: Race, p: [number, number]): number {
  const tr = race.track;
  let m = Infinity;
  for (let i = 0; i < tr.length; i++) {
    const a = tr[i],
      b = tr[(i + 1) % tr.length];
    const dx = b[0] - a[0],
      dy = b[1] - a[1];
    const L = dx * dx + dy * dy || 1;
    const u = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L));
    m = Math.min(m, Math.hypot(a[0] + u * dx - p[0], a[1] + u * dy - p[1]));
  }
  return m;
}

/** ピットレーンからスタートした車 → コースに合流した時刻。
 *  スタートの時点でコースの線から 12 m 以上離れている車（グリッドの車は 0〜1 m。最後尾へ向かう途中の車でも 9 m ほど）。
 *  レースコントロールの文にはこの情報がないので、位置から決める（2024 サンパウロのサインツ・2025 イギリスの 5 台） */
export function pitLaneStarters(race: Race, cars: Map<number, { x: Float32Array; y: Float32Array }> = decodeCars(race)): Map<number, number> {
  const out = new Map<number, number>();
  for (const d of race.drivers) {
    if (d.status === "出走せず") continue;
    const c = cars.get(d.num);
    const p0 = c && carAt(race, c, 0);
    if (!c || !p0 || trackDistance(race, p0) < 12) continue;
    let join = 300; // 5 分たっても合流しなければ、そこまで「ピット」とする
    for (let t = 0; t < 300; t += 0.5) {
      const p = carAt(race, c, t);
      if (p && trackDistance(race, p) < 5) {
        join = t;
        break;
      }
    }
    out.set(d.num, join);
  }
  return out;
}
