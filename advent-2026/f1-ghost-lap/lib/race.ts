// 決勝の全周：2 人の差・順位・周回タイム・ピット・前後の入れ替わり（scripts/fetch_race.py のデータ）

export interface RaceDriver {
  num: number;
  code: string;
  name: string;
  team: string;
  color: string;
  finish: number | null;
  status: string;
  laps: number;
  duration: number | null;
  gapToLeader: number | null;
  /** 周を終えた時刻（秒。添字 0 が 1 周目） */
  end: (number | null)[];
  lapTime: (number | null)[];
  pos: (number | null)[];
  pits: { lap: number; lane: number | null }[];
}
export interface Neutral {
  kind: "SC" | "VSC" | "RED";
  from: number;
  to: number;
}
export interface Race {
  id: string;
  title: string;
  date: string;
  laps: number;
  neutral: Neutral[];
  drivers: RaceDriver[];
  source: { openf1: string; fetched: string };
}

/** 周ごとの差（秒）：B が A の何秒後にその周を終えたか。正なら A が前。どちらかが走っていない周は null */
export function gapSeries(A: RaceDriver, B: RaceDriver): (number | null)[] {
  const n = Math.max(A.end.length, B.end.length);
  return Array.from({ length: n }, (_, i) => {
    const a = A.end[i],
      b = B.end[i];
    return a == null || b == null ? null : b - a;
  });
}

/** 中立（SC・VSC・赤旗）の周か */
export function neutralAt(race: Race, lap: number): Neutral | null {
  return race.neutral.find((n) => lap >= n.from && lap <= n.to) ?? null;
}

/** 周回タイムの「ふつうの周」：ピットに入った周・出た周・中立の周・1 周目を除く */
export function cleanLaps(race: Race, d: RaceDriver): { lap: number; t: number }[] {
  const pit = new Set(d.pits.flatMap((p) => [p.lap, p.lap + 1]));
  return d.lapTime.flatMap((t, i) => {
    const lap = i + 1;
    return t != null && lap > 1 && !pit.has(lap) && !neutralAt(race, lap) ? [{ lap, t }] : [];
  });
}

export interface Summary {
  finish: number | null;
  status: string;
  laps: number;
  firstLapPos: number | null;
  stops: number[];
  best: { lap: number; t: number } | null;
  /** ふつうの周の中央値（ペースの目安） */
  pace: number | null;
}
export function summary(race: Race, d: RaceDriver): Summary {
  const clean = cleanLaps(race, d);
  const best = d.lapTime.reduce<{ lap: number; t: number } | null>((m, t, i) => (t != null && i > 0 && (!m || t < m.t) ? { lap: i + 1, t } : m), null);
  const ts = clean.map((x) => x.t).sort((a, b) => a - b);
  return {
    finish: d.finish,
    status: d.status,
    laps: d.laps,
    firstLapPos: d.pos[0] ?? null,
    stops: d.pits.map((p) => p.lap),
    best,
    pace: ts.length ? ts[Math.floor(ts.length / 2)] : null,
  };
}

export interface Swap {
  lap: number;
  /** 前に出た人 */
  ahead: "a" | "b";
  /** なぜ：その周か前の周に、どちらかがピットに入った・中立の周・それ以外（コース上） */
  why: "pit" | "neutral" | "track";
  pitBy: ("a" | "b")[];
}
/** 2 人の前後が入れ替わった周 */
export function swaps(race: Race, A: RaceDriver, B: RaceDriver): Swap[] {
  const g = gapSeries(A, B);
  const out: Swap[] = [];
  let prev: number | null = null;
  g.forEach((v, i) => {
    if (v == null) return;
    if (prev != null && Math.sign(v) !== Math.sign(prev) && v !== 0) {
      const lap = i + 1;
      const pitBy = (["a", "b"] as const).filter((k) => (k === "a" ? A : B).pits.some((p) => p.lap === lap || p.lap === lap - 1));
      out.push({ lap, ahead: v > 0 ? "a" : "b", why: pitBy.length ? "pit" : neutralAt(race, lap) ? "neutral" : "track", pitBy });
    }
    prev = v;
  });
  return out;
}
