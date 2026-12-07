// 抜き出した場所（data/visits.json）と位置（data/geo.json）から、航路の寄港地を作る（pnpm stops）→ data/stops.json
import { readFileSync, writeFileSync } from "node:fs";
import { parseBook } from "../lib/text.js";
import { dayFrom, distKm, dropOutliers, fillDates, sortByDate, toStops, type Point } from "../lib/voyage.js";

const dir = new URL("../", import.meta.url);
type V = { pid: string; chapter: number; name: string; modern: string; country: string; kind: string; dateText: string; year: number | null; month: number | null; dateBasis: "text" | "context" | "unknown"; checks: string[] };
type H = { lat: number; lon: number; label: string } | null;
const visits: V[] = JSON.parse(readFileSync(new URL("data/visits.json", dir), "utf8"));
const geo: Record<string, { modern: H; asWritten: H }> = JSON.parse(readFileSync(new URL("data/geo.json", dir), "utf8"));
const book = parseBook(readFileSync(new URL("data/src/pg944.txt", dir), "utf8"));
const order = new Map(book.flatMap((c) => c.paragraphs.map((p) => [p.id, p.n] as const)));

const points: Point[] = [];
let noGeo = 0;
for (const v of visits) {
  const h = geo[`${v.pid}|${v.name}`]?.modern;
  if (!h) {
    noGeo++;
    continue;
  }
  // 航海の年でない年月は使わない
  const okYear = v.year != null && v.year >= 1831 && v.year <= 1836;
  points.push({
    pid: v.pid,
    chapter: v.chapter,
    order: order.get(v.pid) ?? 0,
    name: v.name,
    modern: v.modern,
    country: v.country,
    kind: v.kind,
    lat: h.lat,
    lon: h.lon,
    y: okYear ? v.year : null,
    m: okYear ? v.month : null,
    d: okYear ? dayFrom(v.dateText, v.month) : 0,
    basis: okYear ? v.dateBasis : "unknown",
    dateText: v.dateText,
  });
}
fillDates(points);
const sorted0 = sortByDate(points);
// 大きな川・広い地域は、座標が川・地域の真ん中の 1 点なので、日付の順で前後の場所（川・地域でないもの）から 300 km 以上離れていたら航路に使わない
const wide = (p: Point) => p.kind === "river" || p.kind === "region";
const sorted = sorted0.filter((p, i) => {
  if (!wide(p)) return true;
  const prev = sorted0.slice(0, i).reverse().find((q) => !wide(q));
  const next = sorted0.slice(i + 1).find((q) => !wide(q));
  return [prev, next].some((q) => q && distKm(p, q) <= 300);
});
const { kept, dropped } = dropOutliers(sorted);
const stops = toStops(kept);
writeFileSync(new URL("data/stops.json", dir), JSON.stringify({ stops, dropped }, null, 1));
console.error(`場所 ${visits.length}（位置なし ${noGeo}・年月なし ${points.length - sorted0.length}・遠い川や地域 ${sorted0.length - sorted.length}）→ 航路 ${kept.length}（外した ${dropped.length}）→ 寄港地 ${stops.length}`);
for (const d of dropped) console.error(`  外した：${d.pid} ${d.name} → ${d.modern}（${d.y}-${d.m}）`);
for (const s of stops) console.error(`  ${s.id}. ${s.from.y}-${s.from.m} ${s.name}（${s.asWritten}）${s.points.length} か所`);
