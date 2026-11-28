// 探査機と惑星の位置を JPL Horizons から取り、public/data/trajectories.json に保存する（pnpm data）
// - 位置は太陽中心・黄道座標（au）。探査機は打ち上げの翌日から今日まで、惑星は 1977-08-21 から今日まで
// - 最接近（フライバイ）：探査機を天体の中心から見た距離を数日おきに取り、近づいた日のまわりを10分おきに取り直して、
//   いちばん近い時刻と距離（km）を出す。年表を手で書かずに、軌道から計算する
// - Horizons に負荷をかけないよう、問い合わせは1秒ずつあける（全部で約40回）
import { mkdirSync, writeFileSync } from "node:fs";
import { AU_KM, BODIES, CRAFT } from "../lib/craft.js";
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

async function track(id: number, start: string, stepDays: number): Promise<Track> {
  const rows = await vectors(id, "500@10", start, today, `${stepDays} d`);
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
  console.log(`${c.name.ja}：位置を取る（${start} 〜 ${today}、${c.stepDays}日おき）`);
  craft[c.key] = await track(c.horizons, start, c.stepDays);

  for (const body of c.flybys) {
    // 天体の中心から見た位置を数日おきに取り、近づいた日を拾う
    const coarse = await vectors(c.horizons, `500@${body}`, start, today, body === 10 || body === 299 ? "1 d" : "5 d");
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
  bodies[b.id] = await track(b.id, PLANET_START, b.stepDays);
}

mkdirSync("public/data", { recursive: true });
const out = { fetchedAt: new Date().toISOString(), until: today, source: "NASA JPL Horizons (https://ssd.jpl.nasa.gov/horizons/)", frame: "heliocentric ecliptic J2000, au", craft, bodies, milestones };
writeFileSync("public/data/trajectories.json", JSON.stringify(out));
// 最接近の一覧は、サーバー（AI に渡す事実）でも使うので TS でも書く（Vercel Functions にそのまま同梱される）
writeFileSync(
  "lib/milestones.gen.ts",
  `// pnpm data で JPL Horizons から作ったファイル（手で直さない）\nimport type { Milestone } from "./track.js";\n\nexport const MILESTONES: Milestone[] = ${JSON.stringify(milestones, null, 1)};\nexport const FETCHED_AT = ${JSON.stringify(out.fetchedAt)};\n`,
);
console.log(`public/data/trajectories.json に保存（${Math.round(JSON.stringify(out).length / 1024)}KB、最接近 ${milestones.length}件）`);
