// 評価（pnpm eval）。OpenSky から adsb.lol に替えて、見た目と正確さがどれだけ変わるかを数える（2026-12-03 に作り直した）
// 世界の8か所（空港のまわり、半径 250 海里）で、何回か時間をあけて：
// 1. 地球儀全体のもれ：adsb.lol で今飛んでいる飛行機のうち、地球儀全体の位置（3時間ごと、56個の円）にもいるものの割合
// 2. 地球儀全体の古さ：地球儀全体の位置で円の中にいた飛行機のうち、今もまだ飛んでいるものの割合と、位置のずれ（km）
//    地球儀全体の位置は数時間前のものなので、時間がたつほどずれる。何分前の位置かごとに分けて数える
// 3. 経路：便名から出した経路（VRS）で、飛行機が出発地と行き先を結ぶまっすぐな線から何 km 離れているか（空港から 60 km より遠い機体）
// 4. 機種：adsb.lol が機種を返した割合
// 結果は data/eval-run.json に保存し、`pnpm eval --reuse` で取り直さずに表だけ作り直せる。`--rounds=4 --gap=50` で、50分おきに4回
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { MAX_NM, near } from "../lib/adsblol.js";
import { distanceKm } from "../lib/geo.js";
import { routeOfSync } from "../lib/route.js";
import { AIRPORTS } from "../lib/tables.gen.js";
import { world } from "../lib/world.js";

const RUN = "data/eval-run.json";
const SPOTS: Record<string, [number, number]> = {
  haneda: [35.55, 139.78],
  itami: [34.79, 135.44],
  fukuoka: [33.59, 130.45],
  frankfurt: [50.03, 8.57],
  newyork: [40.64, -73.78],
  dubai: [25.25, 55.36],
  singapore: [1.36, 103.99],
  saopaulo: [-23.43, -46.47],
};
const arg = (k: string, d: number) => Number(process.argv.find((a) => a.startsWith(`--${k}=`))?.split("=")[1] ?? d);
const ROUNDS = arg("rounds", 1);
const GAP_MS = arg("gap", 50) * 60_000;
const R_KM = MAX_NM * 1.852;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

interface Row {
  spot: string;
  at: string;
  /** 地球儀全体の位置は何分前のものか */
  ageMin: number;
  live: number;
  liveInWorld: number;
  worldInCircle: number;
  worldStillFlying: number;
  /** まだ飛んでいる飛行機の、地球儀全体の位置と今の位置のずれ（km） */
  shiftKm: number[];
  withType: number;
  /** 空港から 60 km より遠く、経路が引けた機体の、線からのずれ（km） */
  offKm: number[];
  routes: number;
}

async function collect(): Promise<Row[]> {
  const rows: Row[] = [];
  for (let round = 0; round < ROUNDS; round++) {
    const w = await world();
    const worldHex = new Map(w.planes.map((p) => [p[0], p]));
    for (const [spot, [lat, lon]] of Object.entries(SPOTS)) {
      // つながらなかったときは、10秒待って1回だけ聞き直す。それでもだめなら、その場所はとばす
      const got = await near(lat, lon, MAX_NM, "live").catch(async () => {
        await sleep(10_000);
        return near(lat, lon, MAX_NM, "live").catch((err) => {
          console.error(`\n${spot}：${(err as Error).message}`);
          return null;
        });
      });
      if (!got) continue;
      const { time, planes } = got;
      const liveIn = planes.filter((p) => distanceKm(lat, lon, p.lat, p.lon) <= R_KM);
      const liveHex = new Map(liveIn.map((p) => [p.icao24, p]));
      const worldIn = w.planes.filter((p) => distanceKm(lat, lon, p[2], p[3]) <= R_KM);
      const still = worldIn.filter((p) => liveHex.has(p[0]) || planes.some((q) => q.icao24 === p[0]));
      const shiftKm = still.map((p) => {
        const q = planes.find((x) => x.icao24 === p[0])!;
        return Math.round(distanceKm(p[2], p[3], q.lat, q.lon));
      });
      const offKm: number[] = [];
      let routes = 0;
      for (const p of liveIn) {
        const rt = p.callsign ? routeOfSync(p.callsign, p.lat, p.lon) : null;
        if (!rt || rt.offKm == null) continue;
        routes++;
        const a = AIRPORTS[rt.from],
          b = AIRPORTS[rt.to];
        const nearAirport = Math.min(a ? distanceKm(a.lat, a.lon, p.lat, p.lon) : 1e9, b ? distanceKm(b.lat, b.lon, p.lat, p.lon) : 1e9);
        if (nearAirport > 60) offKm.push(Math.round(rt.offKm));
      }
      rows.push({
        spot,
        at: new Date(time * 1000).toISOString().slice(0, 16) + "Z",
        ageMin: Math.round((time - w.time) / 60),
        live: liveIn.length,
        liveInWorld: liveIn.filter((p) => worldHex.has(p.icao24)).length,
        worldInCircle: worldIn.length,
        worldStillFlying: still.length,
        shiftKm,
        withType: liveIn.filter((p) => p.typecode).length,
        offKm,
        routes,
      });
      process.stdout.write(".");
      await sleep(4000);
    }
    // 途中でも結果を残す
    mkdirSync("data", { recursive: true });
    writeFileSync(RUN, JSON.stringify({ ranAt: new Date().toISOString(), rows }, null, 1));
    if (round < ROUNDS - 1) await sleep(GAP_MS);
  }
  console.log();
  return rows;
}

const reuse = process.argv.includes("--reuse") && existsSync(RUN);
const rows: Row[] = reuse ? JSON.parse(readFileSync(RUN, "utf8")).rows : await collect();
if (!reuse) {
  mkdirSync("data", { recursive: true });
  writeFileSync(RUN, JSON.stringify({ ranAt: new Date().toISOString(), rows }, null, 1));
}

// ---------- 表 ----------
const pct = (a: number, b: number) => (b ? `${a.toLocaleString()} / ${b.toLocaleString()}（${Math.round((a / b) * 100)}%）` : "—");
const median = (xs: number[]) => (xs.length ? [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] : null);
const q90 = (xs: number[]) => (xs.length ? [...xs].sort((a, b) => a - b)[Math.floor(xs.length * 0.9)] : null);
const sum = (xs: Row[], k: keyof Row) => xs.reduce((s, r) => s + (r[k] as number), 0);

const L: string[] = [
  `# Day 11 の評価結果（adsb.lol）`,
  ``,
  `- 実行：${rows[0]?.at.slice(0, 10) ?? "—"}（${Object.keys(SPOTS).join("・")} のまわり半径 ${Math.round(R_KM)} km。${[...new Set(rows.map((r) => r.ageMin))].length} 回）`,
  `- 「今」は adsb.lol に今聞いた位置。地球儀全体の位置は、手元の Mac が3時間ごとに 56個の円を聞いて集めたもの`,
  ``,
  `## 地球儀全体の位置の、もれと古さ`,
  ``,
  `| 地球儀全体の位置の古さ | 今飛んでいるもののうち、地球儀全体にもいる | 地球儀全体にいたもののうち、今も飛んでいる | 今も飛んでいるものの位置のずれ（真ん中 / 9割） |`,
  `| --- | --- | --- | --- |`,
];
const ages = [...new Set(rows.map((r) => r.ageMin))].sort((a, b) => a - b);
for (const age of ages) {
  const rs = rows.filter((r) => r.ageMin === age);
  const shift = rs.flatMap((r) => r.shiftKm);
  L.push(`| ${age} 分前 | ${pct(sum(rs, "liveInWorld"), sum(rs, "live"))} | ${pct(sum(rs, "worldStillFlying"), sum(rs, "worldInCircle"))} | ${median(shift) ?? "—"} km / ${q90(shift) ?? "—"} km |`);
}
L.push(``, `場所ごと（いちばん新しい回）：`, ``, `| 場所 | 今飛んでいる | 地球儀全体にもいる |`, `| --- | --- | --- |`);
for (const spot of Object.keys(SPOTS)) {
  const r = rows.filter((x) => x.spot === spot).at(-1);
  if (r) L.push(`| ${spot} | ${r.live} | ${pct(r.liveInWorld, r.live)} |`);
}
const off = rows.flatMap((r) => r.offKm);
L.push(
  ``,
  `## 機種と経路`,
  ``,
  `| 確かめたこと | 結果 |`,
  `| --- | --- |`,
  `| adsb.lol が機種を返した | ${pct(sum(rows, "withType"), sum(rows, "live"))} |`,
  `| 経路が引けた（VRS） | ${pct(sum(rows, "routes"), sum(rows, "live"))} |`,
  `| 経路が実際の飛び方と合う：空港から 60 km より遠い機体が、出発地と行き先を結ぶ線から 30 km 以内 | ${pct(off.filter((k) => k <= 30).length, off.length)}（線からのずれの真ん中 ${median(off) ?? "—"} km） |`,
  ``,
);

const MARK = "<!-- ここから下は手で書いた部分（pnpm eval で作り直しても残る） -->";
const prevMd = existsSync("eval/RESULTS.md") ? readFileSync("eval/RESULTS.md", "utf8") : "";
const hand = prevMd.includes(MARK) ? prevMd.slice(prevMd.indexOf(MARK)) : `${MARK}\n\n## 気づいたこと\n\n（結果を見て書く）\n`;
writeFileSync("eval/RESULTS.md", L.join("\n") + "\n" + hand);
console.log(L.join("\n"));
