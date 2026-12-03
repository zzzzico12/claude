// 評価（pnpm eval）。OpenSky から adsb.lol に替えて、見た目と正確さがどれだけ変わるかを数える（2026-12-03 に作り直した）
// 世界の8か所（空港のまわり、半径 250 海里）で、何回か時間をあけて：
// 1. 地球儀全体のもれ：adsb.lol で今飛んでいる飛行機のうち、地球儀全体の位置（3時間ごと、56個の円）にもいるものの割合
// 2. 地球儀全体の古さ（その場所）：地球儀全体の位置で円の中にいた飛行機のうち、今も円の中を飛んでいるものの割合と、位置のずれ（km）
//    円から出ていった飛行機も「いない」に数えるので、「その場所の点のうち、今もだいたい合っているもの」の割合になる
// 2b. 地球儀全体の古さ（1機ずつ）：地球儀全体の位置から 40機を選び、1機ずつ今の位置を聞く。まだ飛んでいる割合（着陸したかどうか）と、
//    位置のずれ：そのまま置いた点と、速さと向きで進めた点（画面でそうするとよいか）
// 3. 経路：便名から出した経路（VRS）で、飛行機が出発地と行き先を結ぶまっすぐな線から何 km 離れているか（空港から 60 km より遠い機体）
// 4. 機種：adsb.lol が機種を返した割合
// 結果は data/eval-run.json に保存し、`pnpm eval --reuse` で取り直さずに表だけ作り直せる。`--rounds=4 --gap=50` で、50分おきに4回
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { byHex, MAX_NM, near } from "../lib/adsblol.js";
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

/** 2b：1機ずつ聞いた結果 */
interface Sample {
  ageMin: number;
  /** まだ飛んでいた（adsb.lol に今の位置があった） */
  flying: boolean;
  /** そのまま置いた点のずれ・速さと向きで進めた点のずれ（km） */
  staticKm: number | null;
  movedKm: number | null;
}

/** 緯度・経度から、向き（度）に距離 km 進んだところ（大円。src/globe.ts の move と同じ） */
function move(lat: number, lon: number, trackDeg: number, km: number): [number, number] {
  const d = km / 6371,
    t = (trackDeg * Math.PI) / 180,
    a = (lat * Math.PI) / 180,
    b = (lon * Math.PI) / 180;
  const a2 = Math.asin(Math.sin(a) * Math.cos(d) + Math.cos(a) * Math.sin(d) * Math.cos(t));
  const b2 = b + Math.atan2(Math.sin(t) * Math.sin(d) * Math.cos(a), Math.cos(d) - Math.sin(a) * Math.sin(a2));
  return [(a2 * 180) / Math.PI, (b2 * 180) / Math.PI];
}

const SAMPLES = arg("samples", 40);

async function sample(): Promise<Sample[]> {
  const w = await world();
  // 巡航中（時速 500 km 以上）から、ばらばらに選ぶ
  const cruise = w.planes.filter((p) => p[5] != null && p[6] != null && p[6] > 500);
  const picked = [...cruise].sort(() => Math.random() - 0.5).slice(0, SAMPLES);
  const out: Sample[] = [];
  for (const p of picked) {
    const now = await byHex(p[0]).catch(() => undefined);
    if (now === undefined) continue; // つながらなかった
    const ageMin = Math.round((Date.now() / 1000 - w.time) / 60);
    if (!now) out.push({ ageMin, flying: false, staticKm: null, movedKm: null });
    else {
      const [ml, mo] = move(p[2], p[3], p[5]!, (p[6]! * (now.time - w.time)) / 3600);
      out.push({ ageMin, flying: true, staticKm: Math.round(distanceKm(p[2], p[3], now.lat, now.lon)), movedKm: Math.round(distanceKm(ml, mo, now.lat, now.lon)) });
    }
    process.stdout.write("+");
    await sleep(1500);
  }
  return out;
}

/** --append：前の結果に足す（時間をおいて、別の古さの回を増やす） */
const prev: { rows: Row[]; samples: Sample[] } =
  process.argv.includes("--append") && existsSync(RUN) ? { rows: [], samples: [], ...JSON.parse(readFileSync(RUN, "utf8")) } : { rows: [], samples: [] };
const samples: Sample[] = [];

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
    samples.push(...(await sample()));
    // 途中でも結果を残す
    mkdirSync("data", { recursive: true });
    writeFileSync(RUN, JSON.stringify({ ranAt: new Date().toISOString(), rows: [...prev.rows, ...rows], samples: [...prev.samples, ...samples] }, null, 1));
    if (round < ROUNDS - 1) await sleep(GAP_MS);
  }
  console.log();
  return rows;
}

const reuse = process.argv.includes("--reuse") && existsSync(RUN);
const saved = reuse ? (JSON.parse(readFileSync(RUN, "utf8")) as { rows: Row[]; samples?: Sample[] }) : null;
const rows: Row[] = saved ? saved.rows : [...prev.rows, ...(await collect())];
const allSamples: Sample[] = saved ? (saved.samples ?? []) : [...prev.samples, ...samples];

// ---------- 表 ----------
const pct = (a: number, b: number) => (b ? `${a.toLocaleString()} / ${b.toLocaleString()}（${Math.round((a / b) * 100)}%）` : "—");
const median = (xs: number[]) => (xs.length ? [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] : null);
const q90 = (xs: number[]) => (xs.length ? [...xs].sort((a, b) => a - b)[Math.floor(xs.length * 0.9)] : null);
const sum = (xs: Row[], k: keyof Row) => xs.reduce((s, r) => s + (r[k] as number), 0);

// 1回のあいだに数分かかるので、50分おきの回ごとにまとめる（50分単位に丸める）
const bucket = (m: number) => Math.round(m / 50) * 50;
const L: string[] = [
  `# Day 11 の評価結果（adsb.lol）`,
  ``,
  `- 実行：${rows[0]?.at.slice(0, 10) ?? "—"}（${Object.keys(SPOTS).join("・")} のまわり半径 ${Math.round(R_KM)} km。${[...new Set(rows.map((r) => bucket(r.ageMin)))].length} 回）`,
  `- 「今」は adsb.lol に今聞いた位置。地球儀全体の位置は、手元の Mac が3時間ごとに 56個の円を聞いて集めたもの`,
  ``,
  `## 地球儀全体の位置の、もれと古さ（その場所）`,
  ``,
  `| 地球儀全体の位置の古さ | 今その円の中を飛んでいる飛行機のうち、地球儀全体の位置にもいる | 地球儀全体の位置で円の中にいた飛行機のうち、今も円の中を飛んでいる | そのずれ（真ん中 / 9割） |`,
  `| --- | --- | --- | --- |`,
];
const ages = [...new Set(rows.map((r) => bucket(r.ageMin)))].sort((a, b) => a - b);
for (const age of ages) {
  const rs = rows.filter((r) => bucket(r.ageMin) === age);
  const shift = rs.flatMap((r) => r.shiftKm);
  L.push(`| 約 ${Math.min(...rs.map((r) => r.ageMin))} 分前 | ${pct(sum(rs, "liveInWorld"), sum(rs, "live"))} | ${pct(sum(rs, "worldStillFlying"), sum(rs, "worldInCircle"))} | ${median(shift) ?? "—"} km / ${q90(shift) ?? "—"} km |`);
}
if (allSamples.length) {
  L.push(
    ``,
    `## 地球儀全体の位置の古さ（1機ずつ）`,
    ``,
    `地球儀全体の位置から、巡航中の飛行機を選んで1機ずつ今の位置を聞いた。円から出ていった飛行機も追える。`,
    ``,
    `| 地球儀全体の位置の古さ | まだ飛んでいた | ずれ：そのまま置いた点（真ん中 / 9割） | ずれ：速さと向きで進めた点（真ん中 / 9割） |`,
    `| --- | --- | --- | --- |`,
  );
  for (const age of [...new Set(allSamples.map((x) => bucket(x.ageMin)))].sort((a, b) => a - b)) {
    const xs = allSamples.filter((x) => bucket(x.ageMin) === age);
    const fl = xs.filter((x) => x.flying);
    const st = fl.map((x) => x.staticKm!),
      mv = fl.map((x) => x.movedKm!);
    L.push(`| 約 ${Math.min(...xs.map((x) => x.ageMin))} 分前 | ${pct(fl.length, xs.length)} | ${median(st) ?? "—"} km / ${q90(st) ?? "—"} km | ${median(mv) ?? "—"} km / ${q90(mv) ?? "—"} km |`);
  }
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
  `| 経路が実際の飛び方と合う：空港から 60 km より遠い機体の、出発地と行き先を結ぶ線（大円）からのずれ | 30 km 以内 ${pct(off.filter((k) => k <= 30).length, off.length)}、100 km 以内 ${pct(off.filter((k) => k <= 100).length, off.length)}、300 km 以内（画面で線を描く） ${pct(off.filter((k) => k <= 300).length, off.length)}。真ん中 ${median(off) ?? "—"} km |`,
  ``,
);

const MARK = "<!-- ここから下は手で書いた部分（pnpm eval で作り直しても残る） -->";
const prevMd = existsSync("eval/RESULTS.md") ? readFileSync("eval/RESULTS.md", "utf8") : "";
const hand = prevMd.includes(MARK) ? prevMd.slice(prevMd.indexOf(MARK)) : `${MARK}\n\n## 気づいたこと\n\n（結果を見て書く）\n`;
writeFileSync("eval/RESULTS.md", L.join("\n") + "\n" + hand);
console.log(L.join("\n"));
