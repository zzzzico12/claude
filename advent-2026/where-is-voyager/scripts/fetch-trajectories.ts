// 探査機と惑星の位置を JPL Horizons から取り、public/data/trajectories.json に保存する（pnpm data）
// - 位置は太陽中心・黄道座標（au）。探査機は打ち上げの翌日から今日まで、惑星は 1977-08-21 から今日まで
// - 最接近（フライバイ）：探査機を天体の中心から見た距離を数日おきに取り、近づいた日のまわりを10分おきに取り直して、
//   いちばん近い時刻と距離（km）を出す。年表を手で書かずに、軌道から計算する
// - Horizons に負荷をかけないよう、問い合わせは1秒ずつあける（全部で約40回）
import { mkdirSync, writeFileSync } from "node:fs";
import { AU_KM, BODIES, C_KM_S, CRAFT, END } from "../lib/craft.js";
import { vectors } from "../lib/horizons.js";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const today = day(Date.now());
const PLANET_START = "1977-08-21";

/** [x,y,z,...] を float32 の base64 に（ファイルを小さくする） */
function pack(rows: [number, number, number, number][]): string {
  const f = new Float32Array(rows.length * 3);
  rows.forEach((r, i) => f.set([r[1], r[2], r[3]], i * 3));
  return Buffer.from(f.buffer).toString("base64");
}

export interface Track {
  /** 最初の点の時刻（ms） */
  start: number;
  stepDays: number;
  count: number;
  /** float32 の x,y,z（au）を base64 で */
  xyz: string;
}

export interface Milestone {
  craft: string;
  /** 天体の Horizons ID（太陽は 10） */
  body: number;
  time: string;
  km: number;
}

const rowsOf = new Map<string, [number, number, number, number][]>();
async function track(key: string, id: number, start: string, stop: string, stepDays: number): Promise<Track> {
  const rows = await vectors(id, "500@10", start, stop, `${stepDays} d`);
  rowsOf.set(key, rows);
  await sleep(1000);
  return { start: rows[0][0], stepDays, count: rows.length, xyz: pack(rows) };
}

/** 天体の中心から見た距離（km）の、ある期間の最小 */
async function closest(id: number, body: number, start: number, end: number, step: string): Promise<{ time: number; km: number }> {
  const rows = await vectors(id, `500@${body}`, day(start), day(end) === day(start) ? day(end + 86400_000) : day(end), step);
  await sleep(1000);
  let best = { time: 0, km: Infinity };
  for (const [t, x, y, z] of rows) {
    const km = Math.hypot(x, y, z) * AU_KM;
    if (km < best.km) best = { time: t, km };
  }
  return best;
}

/** 数日おきの距離から、近づいた日（極小）を拾う。threshold（km）より近いものだけ */
function minima(rows: [number, number, number, number][], thresholdKm: number, skipUntil = 0): number[] {
  const d = rows.map(([, x, y, z]) => Math.hypot(x, y, z) * AU_KM);
  const out: number[] = [];
  for (let i = 1; i < d.length - 1; i++) if (d[i] <= d[i - 1] && d[i] < d[i + 1] && d[i] < thresholdKm && rows[i][0] > skipUntil) out.push(rows[i][0]);
  return out;
}

const craft: Record<string, Track> = {};
const milestones: Milestone[] = [];
for (const c of CRAFT) {
  const start = day(Date.parse(c.launch) + 86400_000);
  const stop = c.until ?? END;
  console.log(`${c.name.ja}：位置を取る（${start} 〜 ${stop}、${c.stepDays}日おき。今日より先は予報）`);
  craft[c.key] = await track(c.key, c.horizons, start, stop, c.stepDays);

  for (const body of c.flybys) {
    // 天体の中心から見た位置を数日おきに取り、近づいた日を拾う
    const coarse = await vectors(c.horizons, `500@${body}`, start, c.until ?? END, body === 10 || body === 299 ? "1 d" : "5 d");
    await sleep(1000);
    // しきい値：太陽はいちばん近づいた1回だけ、地球は打ち上げ直後を除いて 0.05 au 以内、ほかは 0.1 au 以内
    let days: number[];
    if (body === 10) {
      // 太陽：いちばん近い距離まで近づいた「最初の」回。同じ距離の近日点が何回もあるので、候補をすべて取り直して最初を選ぶ
      const d = coarse.map(([, x, y, z]) => Math.hypot(x, y, z) * AU_KM);
      const cands = minima(coarse, Math.min(...d) * 1.5); // 1日おきだと近日点から半日ずれ、速さ 190 km/s では最大26%遠く見えた。候補は10分おきで取り直すので、ゆるめでよい
      const refined: { time: number; km: number }[] = [];
      for (const t of cands) refined.push(await closest(c.horizons, body, t - 2 * 86400_000, t + 2 * 86400_000, "10 m"));
      const min = Math.min(...refined.map((r) => r.km));
      // 2024-12 からの近日点はどれも約686万km（差は 0.1% ほど。2026年の予報はさらに数千km近い）。0.2% 以内で最初の回を選ぶ
      const first = refined.find((r) => r.km <= min * 1.002)!;
      milestones.push({ craft: c.key, body, time: new Date(first.time).toISOString().slice(0, 16) + "Z", km: Math.round(first.km) });
      console.log(`  ${body} にいちばん近づいた（最初の回）：${new Date(first.time).toISOString().slice(0, 16)}  ${Math.round(first.km).toLocaleString()} km`);
      continue;
    } else
      // 候補は粗い距離で拾う（1日おきだと、速い探査機は1日に数百万km進むので、ゆるめに）。打ち上げ直後を除くのは地球だけ
      days = minima(coarse, (body === 399 ? 0.05 : body === 299 ? 0.02 : 0.1) * AU_KM, body === 399 ? Date.parse(c.launch) + 60 * 86400_000 : 0);
    for (const t of days) {
      const best = await closest(c.horizons, body, t - 4 * 86400_000, t + 4 * 86400_000, "10 m");
      // 金星は、10分おきで確かめて15万km以内のものだけをフライバイとする（パーカーは金星に 1万km ほどまで近づく）
      if (body === 299 && best.km > 150_000) continue;
      milestones.push({ craft: c.key, body, time: new Date(best.time).toISOString().slice(0, 16) + "Z", km: Math.round(best.km) });
      console.log(`  ${body} にいちばん近づいた：${new Date(best.time).toISOString().slice(0, 16)}  ${Math.round(best.km).toLocaleString()} km`);
    }
  }
}

const bodies: Record<number, Track> = {};
for (const b of BODIES) {
  console.log(`${b.name.ja}：位置を取る`);
  bodies[b.id] = await track(`body${b.id}`, b.id, PLANET_START, END, b.stepDays);
}

// ---------- 節目（これまでと、これから）：軌道のデータから計算する ----------
// - 電波の片道が初めて1日（1光日）になった（なる）日：地球との距離 = 光の速さ × 1日
// - 太陽から 100・150・200 au を越えた（越える）日
export interface Event {
  craft: string;
  kind: "lightday" | "au";
  value: number;
  time: string;
}
const events: Event[] = [];
const earthRows = rowsOf.get("body399")!;
const earthAt = (t: number) => {
  const step = earthRows[1][0] - earthRows[0][0];
  const i = Math.min(earthRows.length - 2, Math.max(0, Math.floor((t - earthRows[0][0]) / step)));
  const [t0, x0, y0, z0] = earthRows[i];
  const [, x1, y1, z1] = earthRows[i + 1];
  const u = (t - t0) / step;
  return [x0 + (x1 - x0) * u, y0 + (y1 - y0) * u, z0 + (z1 - z0) * u];
};
const LIGHT_DAY_AU = (C_KM_S * 86400) / AU_KM;
for (const c of CRAFT) {
  const rows = rowsOf.get(c.key)!;
  // 初めて越えた時刻を、点のあいだを直線で補って求める
  const first = (f: (r: [number, number, number, number]) => number, level: number): number | null => {
    for (let i = 1; i < rows.length; i++) {
      const a = f(rows[i - 1]),
        b = f(rows[i]);
      if (a < level && b >= level) return rows[i - 1][0] + ((level - a) / (b - a)) * (rows[i][0] - rows[i - 1][0]);
    }
    return null;
  };
  const sunAu = (r: [number, number, number, number]) => Math.hypot(r[1], r[2], r[3]);
  const earthAu = (r: [number, number, number, number]) => {
    const e = earthAt(r[0]);
    return Math.hypot(r[1] - e[0], r[2] - e[1], r[3] - e[2]);
  };
  const ld = first(earthAu, LIGHT_DAY_AU);
  if (ld) events.push({ craft: c.key, kind: "lightday", value: 1, time: new Date(ld).toISOString().slice(0, 10) });
  for (const au of [100, 150, 200]) {
    const t = first(sunAu, au);
    if (t) events.push({ craft: c.key, kind: "au", value: au, time: new Date(t).toISOString().slice(0, 10) });
  }
}
for (const e of events) console.log(`節目：${e.craft} ${e.kind === "lightday" ? "電波の片道が1日" : `太陽から ${e.value} au`}  ${e.time}`);

mkdirSync("public/data", { recursive: true });
const out = { fetchedAt: new Date().toISOString(), now: today, until: END, source: "NASA JPL Horizons (https://ssd.jpl.nasa.gov/horizons/)", frame: "heliocentric ecliptic J2000, au", craft, bodies, milestones, events };
writeFileSync("public/data/trajectories.json", JSON.stringify(out));
// 最接近の一覧は、サーバー（AI に渡す事実）でも使うので TS でも書く（Vercel Functions にそのまま同梱される）
writeFileSync(
  "lib/milestones.gen.ts",
  `// pnpm data で JPL Horizons から作ったファイル（手で直さない）\nimport type { Milestone } from "./track.js";\n\nexport const MILESTONES: Milestone[] = ${JSON.stringify(milestones, null, 1)};\nexport const EVENTS: { craft: string; kind: "lightday" | "au"; value: number; time: string }[] = ${JSON.stringify(events, null, 1)};\nexport const FETCHED_AT = ${JSON.stringify(out.fetchedAt)};\n`,
);
console.log(`public/data/trajectories.json に保存（${Math.round(JSON.stringify(out).length / 1024)}KB、最接近 ${milestones.length}件）`);
