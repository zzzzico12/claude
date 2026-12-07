// 地名の位置を決める（pnpm geocode）
//
// - Wikidata：名前で検索（wbsearchentities、上位 7 件）→ 座標（P625）と国（P17）を取り、国が合う最初の候補
// - なければ OpenStreetMap の Nominatim（1 秒 1 回）
// - 「今の名前」で引いたもの（AI の対応づけあり）と、「本文の書き方」で引いたもの（くらべる相手）の両方を data/geo.json に
// 問い合わせは data/geo-cache.json にキャッシュ
import { readFileSync, writeFileSync } from "node:fs";
import { locate, saveCache, type Hit } from "../lib/geocoder.js";

const dir = new URL("../", import.meta.url);
type V = { pid: string; name: string; modern: string; country: string; kind: string };
const visits: V[] = JSON.parse(readFileSync(new URL("data/visits.json", dir), "utf8"));

const out: Record<string, { modern: Hit | null; asWritten: Hit | null }> = {};
let i = 0;
for (const v of visits) {
  const key = `${v.pid}|${v.name}`;
  try {
    out[key] = {
      modern: await locate(v.modern, v.country, v.kind),
      // くらべる相手：AI の今の名前・国を使わず、本文の書き方のまま
      asWritten: await locate(v.name, ""),
    };
  } catch (e) {
    console.error(`  ${v.name}：${e instanceof Error ? e.message : e}`);
  }
  if (++i % 25 === 0) {
    saveCache();
    console.error(`  ${i} / ${visits.length}`);
  }
}
saveCache();
writeFileSync(new URL("data/geo.json", dir), JSON.stringify(out, null, 1));
const found = Object.values(out).filter((x) => x.modern).length;
console.error(`位置が決まった：${found} / ${visits.length}（本文の書き方のままでは ${Object.values(out).filter((x) => x.asWritten).length}）`);
