// 正解の航路（eval/route-names.json）に座標を付ける（pnpm route）→ eval/route.json
// 座標は Wikidata（なければ Nominatim）。結果は目で確かめて eval/route.json に保存（コミットする）
import { readFileSync, writeFileSync } from "node:fs";
import { locate, saveCache } from "../lib/geocoder.js";

const dir = new URL("../", import.meta.url);
async function byQid(qid: string) {
  const r = await fetch(`https://www.wikidata.org/wiki/Special:EntityData/${qid}.json`, { headers: { "User-Agent": "advent-2026/darwin-voyage-map (https://github.com/zzzzico12/claude)" } });
  const e = (await r.json()).entities[qid];
  const c = e.claims.P625[0].mainsnak.datavalue.value;
  return { lat: c.latitude as number, lon: c.longitude as number, label: e.labels.en.value as string, qid, source: "wikidata" as const };
}
const src = JSON.parse(readFileSync(new URL("eval/route-names.json", dir), "utf8"));
const stops = [];
for (const s of src.stops) {
  // 検索で別のものに当たるときは、Wikidata の QID を指定して座標を取る（Buenos Aires が州に当たった）
  const h = s.qid ? await byQid(s.qid) : await locate(s.q, s.country);
  stops.push({ ...s, lat: h ? Math.round(h.lat * 1e4) / 1e4 : null, lon: h ? Math.round(h.lon * 1e4) / 1e4 : null, matched: h?.label ?? null, qid: h?.qid ?? null });
  console.log(`${s.ym} ${s.name.padEnd(40)} ${h ? `${h.lat.toFixed(2)},${h.lon.toFixed(2)} ${h.label} ${h.qid ?? h.source}` : "なし"}`);
}
saveCache();
writeFileSync(new URL("eval/route.json", dir), JSON.stringify({ source: src.source, stops }, null, 1));
