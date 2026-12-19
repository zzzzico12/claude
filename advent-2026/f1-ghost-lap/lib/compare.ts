// 2 人のラップを「スタートからの距離」でそろえて比べる。画面・API・評価で同じものを使う
// データは scripts/fetch.py が作る public/data/<予選>.json

export interface Driver {
  /** 距離のそろえ方の診断（scripts/fetch.py の align） */
  diag?: { posErrMedian: number; scale: number };
  num: number;
  code: string;
  name: string;
  team: string;
  color: string;
  /** 公式の周回タイム（秒） */
  lap: number;
  lapNumber: number;
  /** そのタイムを出した予選のパート（1〜3） */
  q: number;
  /** 距離の刻み（step m）ごとの、スタートからの時刻（秒） */
  t: number[];
  /** 速度（km/h）・スロットル（%）・ブレーキ（0/1）・ギア */
  v: number[];
  thr: number[];
  brk: number[];
  gear: number[];
  /** エンジンの回転数・DRS（1 で開） */
  rpm: number[];
  drs: number[];
  /** 公式のセクタータイム（秒。ないときは null） */
  sec: (number | null)[];
  /** ブレーキを踏み始めた位置 [距離 m, 不確かさ ±m] */
  brakes: [number, number][];
}

export interface Corner {
  n: number;
  letter: string;
  /** スタートからの距離（m） */
  s: number;
}

export interface Session {
  id: string;
  title: string;
  note: string;
  circuit: string;
  date: string;
  length: number;
  step: number;
  rotation: number;
  xy: [number, number][];
  corners: Corner[];
  /** セクター 1・2 の終わりの距離（m） */
  sectors: number[];
  drivers: Driver[];
  source: { openf1: string; multiviewer: string; fetched: string };
}

export interface SessionSummary {
  id: string;
  title: string;
  note: string;
  circuit: string;
  date: string;
  drivers: number;
  /** 有名な予選（手で書いた説明つき） */
  featured?: boolean;
}

/** 距離 s（m）での値を、刻みの間で直線補間して返す */
export function at(arr: number[], step: number, s: number): number {
  const x = Math.max(0, s / step);
  const i = Math.min(arr.length - 2, Math.floor(x));
  const u = Math.min(1, x - i);
  return arr[i] + (arr[i + 1] - arr[i]) * u;
}

/** 刻みの距離（最後だけは 1 周の長さ） */
export function gridS(session: Session, i: number): number {
  return Math.min(i * session.step, session.length);
}

/** 時刻 T（秒）にいる距離（m）。t は増加列なので二分探索 */
export function distAtTime(session: Session, d: Driver, T: number): number {
  const t = d.t;
  if (T <= t[0]) return 0;
  if (T >= t[t.length - 1]) return session.length;
  let lo = 0,
    hi = t.length - 1;
  while (hi - lo > 1) {
    const m = (lo + hi) >> 1;
    if (t[m] <= T) lo = m;
    else hi = m;
  }
  const s0 = gridS(session, lo),
    s1 = gridS(session, hi);
  return s0 + ((s1 - s0) * (T - t[lo])) / (t[hi] - t[lo] || 1e-9);
}

/** 距離 s（m）での位置（基準線の上） */
export function xyAt(session: Session, s: number): [number, number] {
  return [at(session.xy.map((p) => p[0]), session.step, s), at(session.xy.map((p) => p[1]), session.step, s)];
}

/** 距離 s での時刻。最後の刻みは step より短いことがあるので gridS を使って補間する */
export function timeAt(session: Session, d: Driver, s: number): number {
  const n = d.t.length;
  if (s >= session.length) return d.t[n - 1];
  const i = Math.min(n - 2, Math.floor(s / session.step));
  const s0 = gridS(session, i),
    s1 = gridS(session, i + 1);
  return d.t[i] + ((d.t[i + 1] - d.t[i]) * (s - s0)) / (s1 - s0 || 1e-9);
}

/** 近いコーナー（シケインなど）をまとめた区間。区切りはコーナーとコーナーの中間 */
export interface Section {
  /** 「ターン1〜2」などの番号 */
  turns: number[];
  label: string;
  /** コーナーの位置（まとめたものは最初と最後） */
  from: number;
  to: number;
  /** 区間の始まりと終わり（m） */
  start: number;
  end: number;
}

const GROUP_M = 150;
const GROUP_MAX_M = 300;

export function sections(session: Session): Section[] {
  const groups: Corner[][] = [];
  for (const c of session.corners) {
    const g = groups[groups.length - 1];
    // 近いコーナーはまとめる。ただし長くつながりすぎないよう、まとめる長さは GROUP_MAX_M まで
    if (g && c.s - g[g.length - 1].s < GROUP_M && c.s - g[0].s < GROUP_MAX_M) g.push(c);
    else groups.push([c]);
  }
  return groups.map((g, i) => {
    const from = g[0].s,
      to = g[g.length - 1].s;
    const prev = groups[i - 1],
      next = groups[i + 1];
    const start = prev ? (prev[prev.length - 1].s + from) / 2 : 0;
    const end = next ? (to + next[0].s) / 2 : session.length;
    const turns = g.map((c) => c.n);
    const name = (c: Corner) => `${c.n}${c.letter}`;
    const label = g.length === 1 ? `ターン${name(g[0])}` : `ターン${name(g[0])}〜${name(g[g.length - 1])}`;
    return { turns, label, from, to, start, end };
  });
}

export interface SectionDiff {
  section: Section;
  /** この区間で B が A より余計にかかった時間（秒）。正なら A が速い */
  dt: number;
  /** 区間の終わりでの差（秒、正なら A が前） */
  gapAfter: number;
  /** ブレーキを踏み始めた位置（m）。区間の中で最初のもの。なければ null */
  brakeA: [number, number] | null;
  brakeB: [number, number] | null;
  /** B のほうが何 m 奥で踏んだか（正なら B が遅く踏んだ）。どちらかが踏んでいなければ null */
  brakeLater: number | null;
  /** 差が測定の不確かさより大きいか */
  brakeSure: boolean;
  minA: number;
  minB: number;
  /** 区間の終わり（次の直線の入り口）の速度 */
  exitA: number;
  exitB: number;
}

export function firstBrake(d: Driver, start: number, end: number): [number, number] | null {
  return d.brakes.find(([s]) => s >= start && s < end) ?? null;
}

function minIn(session: Session, arr: number[], start: number, end: number): number {
  let m = Infinity;
  for (let i = Math.ceil(start / session.step); i * session.step <= end && i < arr.length; i++) m = Math.min(m, arr[i]);
  return m === Infinity ? at(arr, session.step, start) : m;
}

export function compare(session: Session, a: Driver, b: Driver): SectionDiff[] {
  return sections(session).map((section) => {
    const { start, end } = section;
    const dt = timeAt(session, b, end) - timeAt(session, b, start) - (timeAt(session, a, end) - timeAt(session, a, start));
    const gapAfter = timeAt(session, b, end) - timeAt(session, a, end);
    // ブレーキは、区間の始まりから最後のコーナーの少し先までで探す
    const brakeA = firstBrake(a, start, section.to + 30),
      brakeB = firstBrake(b, start, section.to + 30);
    const brakeLater = brakeA && brakeB ? brakeB[0] - brakeA[0] : null;
    const brakeSure = brakeLater != null && brakeA && brakeB ? Math.abs(brakeLater) > brakeA[1] + brakeB[1] : false;
    return {
      section,
      dt,
      gapAfter,
      brakeA,
      brakeB,
      brakeLater,
      brakeSure,
      minA: minIn(session, a.v, start, end),
      minB: minIn(session, b.v, start, end),
      exitA: at(a.v, session.step, end),
      exitB: at(b.v, session.step, end),
    };
  });
}

/** 距離ごとのタイム差（B − A、秒）。グラフ用 */
export function deltaCurve(session: Session, a: Driver, b: Driver): number[] {
  return a.t.map((ta, i) => b.t[i] - ta);
}

const r = (x: number, k: number) => Math.round(x * 10 ** k) / 10 ** k;

/** AI に渡す事実。数字はここで丸め、AI はこの数字だけを使う */
export function facts(session: Session, a: Driver, b: Driver) {
  const diffs = compare(session, a, b);
  const total = r(b.lap - a.lap, 3);
  return {
    session: `${session.title}（${session.circuit}）`,
    A: { name: a.name, code: a.code, team: a.team, lap: a.lap },
    B: { name: b.name, code: b.code, team: b.team, lap: b.lap },
    totalGapSec: total,
    note: "位置と車のデータは約 3.7 Hz（300 km/h で約 20 m ごと）。ブレーキの位置は ± 数 m〜十数 m の誤差がある",
    sections: diffs.map((d) => ({
      label: d.section.label,
      firstTurn: d.section.turns[0],
      faster: Math.abs(d.dt) < 0.005 ? "互角" : d.dt > 0 ? a.code : b.code,
      gainSec: r(Math.abs(d.dt), 3),
      gapAfterSec: r(d.gapAfter, 3),
      brake:
        d.brakeLater == null
          ? d.brakeA || d.brakeB
            ? `${d.brakeA ? a.code : b.code} だけがブレーキを踏んだ`
            : "どちらもブレーキなし"
          : d.brakeSure
            ? `${d.brakeLater > 0 ? b.code : a.code} が ${r(Math.abs(d.brakeLater), 0)} m 奥で踏み始めた`
            : "踏み始めの位置の差は誤差の範囲",
      brakeLaterM: d.brakeLater == null ? null : r(Math.abs(d.brakeLater), 0),
      minSpeedKmh: { [a.code]: Math.round(d.minA), [b.code]: Math.round(d.minB) },
      exitSpeedKmh: { [a.code]: Math.round(d.exitA), [b.code]: Math.round(d.exitB) },
    })),
  };
}

/** facts に出てくる数字（AI の文章の数字を照合する相手） */
export function allowedNumbers(f: ReturnType<typeof facts>): number[] {
  const out: number[] = [];
  const walk = (v: unknown) => {
    if (typeof v === "number") out.push(v, Math.abs(v));
    else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === "object") Object.values(v).forEach(walk);
  };
  walk(f);
  // 速度の差・コーナー番号
  for (const s of f.sections) {
    const m = Object.values(s.minSpeedKmh),
      e = Object.values(s.exitSpeedKmh);
    out.push(Math.abs(m[0] - m[1]), Math.abs(e[0] - e[1]));
  }
  return out;
}

/** 位置とのずれの中央値がこれより大きい周は、テレメトリの記録が乱れている（1,864 周のうち 20 周。多くは 2026 年） */
export const SHAKY_M = 15;
export const shaky = (d: Driver) => (d.diag?.posErrMedian ?? 0) > SHAKY_M;
