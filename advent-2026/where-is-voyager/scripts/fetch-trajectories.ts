// 探査機と惑星の位置を JPL Horizons から取り、public/data/trajectories.json に保存する（pnpm data）
// - 位置は太陽中心・黄道座標（au）。探査機は打ち上げの翌日から今日まで、惑星は 1977-08-21 から今日まで
// - 最接近（フライバイ）：探査機を天体の中心から見た距離を数日おきに取り、近づいた日のまわりを10分おきに取り直して、
//   いちばん近い時刻と距離（km）を出す。年表を手で書かずに、軌道から計算する
// - 最接近の前後10日は、探査機と天体の位置を1時間おきに取り足す。数日おきのままだと、拡大したときに
//   探査機の線が天体からずれて見えた（フライバイの数時間で向きが大きく変わるのを、直線でつないでいたため）
// - Horizons に負荷をかけないよう、問い合わせは1秒ずつあける（全部で約80回）
import { mkdirSync, writeFileSync } from "node:fs";
import { AU_KM, BODIES, C_KM_S, CRAFT } from "../lib/craft.js";
import { vectors } from "../lib/horizons.js";
import type { Event, Milestone } from "../lib/track.js";

type Row = [number, number, number, number];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const minute = (ms: number) => new Date(ms).toISOString().slice(0, 16).replace("T", " ");
const today = day(Date.now());
const PLANET_START = "1977-08-21";
const DENSE_DAYS = 10;

/** 時刻（uint32 の分。1970年から）と位置（float32 の au）を base64 に（ファイルを小さくする） */
function pack(rows: Row[]) {
  const t = new Uint32Array(rows.length);
  const f = new Float32Array(rows.length * 3);
  rows.forEach((r, i) => {
    t[i] = Math.round(r[0] / 60_000);
    f.set([r[1], r[2], r[3]], i * 3);
  });
  return { count: rows.length, t: Buffer.from(t.buffer).toString("base64"), xyz: Buffer.from(f.buffer).toString("base64") };
}

/** 2つの点の並びを時刻の順にまとめる（同じ時刻は1つに） */
function merge(a: Row[], b: Row[]): Row[] {
  const m = new Map<number, Row>();
  for (const r of [...a, ...b]) m.set(Math.round(r[0] / 60_000), r);
  return [...m.values()].sort((x, y) => x[0] - y[0]);
}

/** 天体の中心から見た距離（km）の、ある期間の最小 */
async function closest(id: number, body: number, start: number, end: number, step: string): Promise<{ time: number; km: number }> {
  const rows = await vectors(id, `500@${body}`, day(start), day(end), step);
  await sleep(1000);
  let best = { time: 0, km: Infinity };
  for (const [t, x, y, z] of rows) {
    const km = Math.hypot(x, y, z) * AU_KM;
    if (km < best.km) best = { time: t, km };
  }
  return best;
}

/** 数日おきの距離から、近づいた日（極小）を拾う。threshold（km）より近いものだけ */
function minima(rows: Row[], thresholdKm: number, skipUntil = 0): number[] {
  const d = rows.map(([, x, y, z]) => Math.hypot(x, y, z) * AU_KM);
  const out: number[] = [];
  for (let i = 1; i < d.length - 1; i++) if (d[i] <= d[i - 1] && d[i] < d[i + 1] && d[i] < thresholdKm && rows[i][0] > skipUntil) out.push(rows[i][0]);
  return out;
}

// ---------- 探査機の位置と、最接近 ----------
const craftRows = new Map<string, Row[]>();
const milestones: Milestone[] = [];
for (const c of CRAFT) {
  const start = day(Date.parse(c.launch) + 86400_000);
  const stop = c.until && c.until < today ? c.until : today;
  console.log(`${c.name.ja}：位置を取る（${start} 〜 ${stop}、${c.stepDays}日おき）`);
  craftRows.set(c.key, await vectors(c.horizons, "500@10", start, stop, `${c.stepDays} d`));
  await sleep(1000);

  for (const body of c.flybys) {
    const coarse = await vectors(c.horizons, `500@${body}`, start, stop, body === 10 || body === 299 ? "1 d" : "5 d");
    await sleep(1000);
    if (body === 10) {
      // 太陽：いちばん近い距離まで近づいた「最初の」回。同じ距離の近日点が何回もあるので、候補をすべて取り直して最初を選ぶ
      // 1日おきだと近日点から半日ずれ、速さ 190 km/s では最大26%遠く見えた。候補は10分おきで取り直すので、ゆるめでよい
      const d = coarse.map(([, x, y, z]) => Math.hypot(x, y, z) * AU_KM);
      const refined: { time: number; km: number }[] = [];
      for (const t of minima(coarse, Math.min(...d) * 1.5)) refined.push(await closest(c.horizons, body, t - 2 * 86400_000, t + 2 * 86400_000, "10 m"));
      const min = Math.min(...refined.map((r) => r.km));
      // 2024-12 からの近日点はどれも約686万km（差は 0.1% ほど）。0.2% 以内で最初の回を選ぶ
      const first = refined.find((r) => r.km <= min * 1.002)!;
      milestones.push({ craft: c.key, body, time: new Date(first.time).toISOString().slice(0, 16) + "Z", km: Math.round(first.km) });
      continue;
    }
    // 候補は粗い距離で拾う（速い探査機は1日に数百万km進むので、ゆるめに）。打ち上げ直後を除くのは地球だけ
    const days = minima(coarse, (body === 399 ? 0.05 : body === 299 ? 0.02 : 0.1) * AU_KM, body === 399 ? Date.parse(c.launch) + 60 * 86400_000 : 0);
    for (const t of days) {
      const best = await closest(c.horizons, body, t - 4 * 86400_000, t + 4 * 86400_000, "10 m");
      // 金星は、10分おきで確かめて15万km以内のものだけをフライバイとする（パーカーは金星に 1万km ほどまで近づく）
      if (body === 299 && best.km > 150_000) continue;
      milestones.push({ craft: c.key, body, time: new Date(best.time).toISOString().slice(0, 16) + "Z", km: Math.round(best.km) });
    }
  }
}
for (const m of milestones) console.log(`  最接近：${m.craft} ${m.body}  ${m.time}  ${m.km.toLocaleString()} km`);

// ---------- 惑星の位置 ----------
const bodyRows = new Map<number, Row[]>();
for (const b of BODIES) {
  console.log(`${b.name.ja}：位置を取る`);
  bodyRows.set(b.id, await vectors(b.id, "500@10", PLANET_START, today, `${b.stepDays} d`));
  await sleep(1000);
}

// ---------- 最接近の前後を1時間おきに取り足す（探査機と、近づいた惑星） ----------
for (const m of milestones) {
  const c = CRAFT.find((x) => x.key === m.craft)!;
  const t = Date.parse(m.time);
  const a = minute(Math.max(t - DENSE_DAYS * 86400_000, Date.parse(c.launch) + 86400_000));
  const b = minute(Math.min(t + DENSE_DAYS * 86400_000, Date.now()));
  craftRows.set(c.key, merge(craftRows.get(c.key)!, await vectors(c.horizons, "500@10", a, b, "1 h")));
  await sleep(1000);
  if (m.body !== 10) {
    bodyRows.set(m.body, merge(bodyRows.get(m.body)!, await vectors(m.body, "500@10", a, b, "1 h")));
    await sleep(1000);
  }
}

// ---------- 節目（これまで）：軌道のデータから計算する ----------
// - 電波の片道が初めて1日（1光日）になった日：地球との距離 = 光の速さ × 1日
// - 太陽から 100・150 au を越えた日
const events: Event[] = [];
const earthRows = bodyRows.get(399)!;
const earthAt = (t: number) => {
  let lo = 0,
    hi = earthRows.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (earthRows[mid][0] <= t) lo = mid;
    else hi = mid;
  }
  const [t0, x0, y0, z0] = earthRows[lo];
  const [t1, x1, y1, z1] = earthRows[hi];
  const u = t1 === t0 ? 0 : Math.min(1, Math.max(0, (t - t0) / (t1 - t0)));
  return [x0 + (x1 - x0) * u, y0 + (y1 - y0) * u, z0 + (z1 - z0) * u];
};
const LIGHT_DAY_AU = (C_KM_S * 86400) / AU_KM;
for (const c of CRAFT) {
  const rows = craftRows.get(c.key)!;
  // 初めて越えた時刻を、点のあいだを直線で補って求める
  const first = (f: (r: Row) => number, level: number): number | null => {
    for (let i = 1; i < rows.length; i++) {
      const a = f(rows[i - 1]),
        b = f(rows[i]);
      if (a < level && b >= level) return rows[i - 1][0] + ((level - a) / (b - a)) * (rows[i][0] - rows[i - 1][0]);
    }
    return null;
  };
  const sunAu = (r: Row) => Math.hypot(r[1], r[2], r[3]);
  const earthAu = (r: Row) => {
    const e = earthAt(r[0]);
    return Math.hypot(r[1] - e[0], r[2] - e[1], r[3] - e[2]);
  };
  const ld = first(earthAu, LIGHT_DAY_AU);
  if (ld) events.push({ craft: c.key, kind: "lightday", value: 1, time: new Date(ld).toISOString().slice(0, 10) });
  for (const au of [100, 150]) {
    const t = first(sunAu, au);
    if (t) events.push({ craft: c.key, kind: "au", value: au, time: new Date(t).toISOString().slice(0, 10) });
  }
}
for (const e of events) console.log(`節目：${e.craft} ${e.kind === "lightday" ? "電波の片道が1日" : `太陽から ${e.value} au`}  ${e.time}`);

mkdirSync("public/data", { recursive: true });
const out = {
  fetchedAt: new Date().toISOString(),
  until: today,
  source: "NASA JPL Horizons (https://ssd.jpl.nasa.gov/horizons/)",
  frame: "heliocentric ecliptic J2000, au",
  craft: Object.fromEntries([...craftRows].map(([k, r]) => [k, pack(r)])),
  bodies: Object.fromEntries([...bodyRows].map(([k, r]) => [k, pack(r)])),
  milestones,
  events,
};
writeFileSync("public/data/trajectories.json", JSON.stringify(out));
// 最接近と節目は、サーバー（AI に渡す事実）でも使うので TS でも書く（Vercel Functions にそのまま同梱される）
writeFileSync(
  "lib/milestones.gen.ts",
  `// pnpm data で JPL Horizons から作ったファイル（手で直さない）\nimport type { Event, Milestone } from "./track.js";\n\nexport const MILESTONES: Milestone[] = ${JSON.stringify(milestones, null, 1)};\nexport const EVENTS: Event[] = ${JSON.stringify(events, null, 1)};\nexport const FETCHED_AT = ${JSON.stringify(out.fetchedAt)};\nexport const UNTIL = ${JSON.stringify(today)};\n`,
);
console.log(`public/data/trajectories.json に保存（${Math.round(JSON.stringify(out).length / 1024)}KB、最接近 ${milestones.length}件、節目 ${events.length}件）`);
