// 評価（pnpm eval）。仕様の「空港の近くで、表示した便と実際に見えた飛行機が一致した割合」を、人が空港へ行くかわりに自動で数える
// 羽田・伊丹・成田・福岡の近く（滑走路の延長線の下あたり）で、5分おきに何回か：
// 1. 特定：アプリが「いちばん見えやすい」とした飛行機（半径10km でいちばん低い）が、別の受信網（adsb.lol）で見ても同じ機体か
//    （OpenSky と adsb.lol は、別々のボランティアの受信機で集めている）
// 2. 機種：OpenSky の機体データから出した機種が、adsb.lol が返す機種と同じか
// 3. 経路：便名から出した経路（VRS）で、飛行機が出発地と行き先を結ぶまっすぐな線から何 km 離れているか。
//    空港の近くは着陸・離陸のために回り込むので、行き先か出発地から 60 km 以内は「空港の近く」として別に数える
// 結果は data/eval-run.json に保存し、`pnpm eval --reuse` で取り直さずに表だけ作り直せる
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { distanceKm } from "../lib/geo.js";
import { overhead } from "../lib/overhead.js";
import { UA } from "../lib/route.js";

const RUN = "data/eval-run.json";
const SPOTS: Record<string, [number, number]> = { haneda: [35.55, 139.84], itami: [34.76, 135.47], narita: [35.72, 140.43], fukuoka: [33.6, 130.47] };
const ROUNDS = Number(process.argv.find((a) => a.startsWith("--rounds="))?.slice(9) ?? 6);
const GAP_MS = 5 * 60_000;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

interface Row {
  spot: string;
  at: string;
  /** アプリの1番目（いちばん低い） */
  icao24: string | null;
  callsign: string | null;
  altM: number | null;
  /** adsb.lol の、同じ半径でいちばん低い機体 */
  otherIcao24: string | null;
  otherCallsign: string | null;
  /** アプリの全機について：機種（OpenSky の機体データ）と adsb.lol の機種 */
  types: { icao24: string; ours: string | null; theirs: string | null }[];
  /** アプリの全機について：経路と、まっすぐな線からのずれ */
  routes: { callsign: string; from: string; to: string; offKm: number | null; nearAirportKm: number | null }[];
  planes: number;
}

async function adsbLol(lat: number, lon: number) {
  // adsb.lol の半径は海里（10 km ≒ 5.4 海里）
  const res = await fetch(`https://api.adsb.lol/v2/point/${lat}/${lon}/5.4`, { headers: { "User-Agent": UA } });
  if (!res.ok) throw new Error(`adsb.lol が HTTP ${res.status}`);
  const j = (await res.json()) as { ac?: Record<string, unknown>[] };
  return (j.ac ?? [])
    .filter((a) => typeof a.alt_baro === "number" && typeof a.lat === "number" && distanceKm(lat, lon, a.lat as number, a.lon as number) <= 10)
    .map((a) => ({ hex: String(a.hex).toLowerCase(), flight: String(a.flight ?? "").trim(), type: (a.t as string) ?? null, altM: ((a.alt_geom ?? a.alt_baro) as number) * 0.3048 }))
    .sort((a, b) => a.altM - b.altM);
}

async function collect(): Promise<Row[]> {
  const rows: Row[] = [];
  for (let round = 0; round < ROUNDS; round++) {
    for (const [spot, [lat, lon]] of Object.entries(SPOTS)) {
      const [ours, theirs] = await Promise.all([overhead(lat, lon), adsbLol(lat, lon)]);
      const first = ours.planes[0];
      const byHex = new Map(theirs.map((a) => [a.hex, a]));
      rows.push({
        spot,
        at: new Date().toISOString().slice(0, 16) + "Z",
        icao24: first?.icao24 ?? null,
        callsign: first?.callsign ?? null,
        altM: first?.altM ?? null,
        otherIcao24: theirs[0]?.hex ?? null,
        otherCallsign: theirs[0]?.flight ?? null,
        types: ours.planes.map((p) => ({ icao24: p.icao24, ours: p.aircraft?.typecode ?? null, theirs: byHex.get(p.icao24)?.type ?? null })),
        routes: ours.planes
          .filter((p) => p.route)
          .map((p) => {
            const near = [p.route!.fromAirport, p.route!.toAirport].filter(Boolean).map((a) => distanceKm(a!.lat, a!.lon, p.lat, p.lon));
            return { callsign: p.callsign, from: p.route!.from, to: p.route!.to, offKm: p.route!.offKm, nearAirportKm: near.length ? Math.min(...near) : null };
          }),
        planes: ours.planes.length,
      });
      process.stdout.write(".");
      await sleep(2000);
    }
    if (round < ROUNDS - 1) await sleep(GAP_MS);
  }
  console.log();
  return rows;
}

const reuse = process.argv.includes("--reuse") && existsSync(RUN);
const rows: Row[] = reuse ? JSON.parse(readFileSync(RUN, "utf8")).rows : await collect();
if (!reuse) writeFileSync(RUN, JSON.stringify({ ranAt: new Date().toISOString(), rows }, null, 1));

// ---------- 表 ----------
const pct = (a: number, b: number) => (b ? `${a} / ${b}（${Math.round((a / b) * 100)}%）` : "—");
const withPlane = rows.filter((r) => r.icao24);
const same = withPlane.filter((r) => r.icao24 === r.otherIcao24);
const types = rows.flatMap((r) => r.types).filter((x) => x.theirs);
const typeKnown = types.filter((x) => x.ours);
const typeSame = typeKnown.filter((x) => x.ours === x.theirs);
const allPlanes = rows.reduce((s, r) => s + r.planes, 0);
const routes = rows.flatMap((r) => r.routes);
const far = routes.filter((r) => r.nearAirportKm != null && r.nearAirportKm > 60 && r.offKm != null);
const near = routes.filter((r) => r.nearAirportKm != null && r.nearAirportKm <= 60 && r.offKm != null);
const ok = (xs: typeof routes, km: number) => xs.filter((r) => r.offKm! <= km).length;

const L: string[] = [`# Day 11 の評価結果`, ``, `- 実行：${rows[0]?.at.slice(0, 10) ?? "—"}（${[...new Set(rows.map((r) => r.spot))].join("・")} の近くで、5分おきに ${ROUNDS} 回）`, ``];
L.push(`| 確かめたこと | 結果 |`, `| --- | --- |`);
const missed = rows.filter((r) => !r.icao24 && r.otherIcao24);
L.push(`| OpenSky に飛行機が1機以上いた（別の受信網 adsb.lol では飛行機が見えていた回のうち） | ${pct(rows.filter((r) => r.otherIcao24).length - missed.length, rows.filter((r) => r.otherIcao24).length)} |`);
L.push(`| 「いちばん見えやすい」とした飛行機が、別の受信網（adsb.lol）でもいちばん低い機体だった | ${pct(same.length, withPlane.length)} |`);
L.push(`| 機種が引けた（OpenSky の機体データ。adsb.lol に機種がある機体のうち） | ${pct(typeKnown.length, types.length)} |`);
L.push(`| 引けた機種が adsb.lol の機種と同じ | ${pct(typeSame.length, typeKnown.length)} |`);
L.push(`| 経路が引けた（VRS。表示した全機のうち） | ${pct(routes.length, allPlanes)} |`);
// 空港の近くで数えるので、ほとんどの機体は空港から 60 km 以内（離着陸のために回り込む）。遠い機体がいたときだけ分けて出す
if (far.length) L.push(`| 経路が実際の飛び方と合う：空港から 60 km より遠い機体が、出発地と行き先を結ぶ線から 30 km 以内 | ${pct(ok(far, 30), far.length)} |`);
L.push(`| 経路が実際の飛び方と合う：出発地と行き先を結ぶ線から 30 km 以内${far.length ? "（空港から 60 km 以内）" : ""} | ${pct(ok(near, 30), near.length)} |`, ``);
if (missed.length) {
  L.push(`OpenSky に1機もいなかったのに、adsb.lol では飛行機が見えていた回：`, ``);
  const bySpot = new Map<string, number>();
  for (const r of missed) bySpot.set(r.spot, (bySpot.get(r.spot) ?? 0) + 1);
  L.push(`- ${[...bySpot].map(([k, n]) => `${k} ${n}回`).join("、")}（${ROUNDS}回のうち）`, ``);
}
const diff = withPlane.filter((r) => r.icao24 !== r.otherIcao24);
if (diff.length) {
  L.push(`いちばん低い機体が食い違ったとき：`, ``);
  for (const r of diff) L.push(`- ${r.spot} ${r.at}：アプリ ${r.callsign || r.icao24}（${Math.round(r.altM ?? 0)} m）／ adsb.lol ${r.otherCallsign || r.otherIcao24}`);
  L.push(``);
}
const wrongType = typeKnown.filter((x) => x.ours !== x.theirs);
if (wrongType.length) L.push(`機種が食い違ったもの：${wrongType.map((x) => `${x.icao24}（${x.ours} / ${x.theirs}）`).join("、")}`, ``);
const offList = far.filter((r) => r.offKm! > 30);
if (offList.length) L.push(`経路が合わなかったもの（空港から遠いのに線から 30 km 超）：${offList.map((r) => `${r.callsign} ${r.from}→${r.to}（${Math.round(r.offKm!)} km）`).join("、")}`, ``);

const MARK = "<!-- ここから下は手で書いた部分（pnpm eval で作り直しても残る） -->";
const prevMd = existsSync("eval/RESULTS.md") ? readFileSync("eval/RESULTS.md", "utf8") : "";
const hand = prevMd.includes(MARK) ? prevMd.slice(prevMd.indexOf(MARK)) : `${MARK}\n\n## 気づいたこと\n\n（結果を見て書く）\n`;
writeFileSync("eval/RESULTS.md", L.join("\n") + "\n" + hand);
console.log(L.join("\n"));
