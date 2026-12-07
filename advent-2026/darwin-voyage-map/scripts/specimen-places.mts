// 標本の採集地の文字に位置を付ける（pnpm specimen-places）→ data/specimen-places.json
//
// 1. 本文から作った地名の一覧（本文の書き方・今の名前 → 位置）で引く（「Port Desire, Patagonia; S. Amer:」→ Puerto Deseado）
// 2. 引けなかった採集地は、Claude に今の地名と国に直させ（50 件ずつ、構造化出力）、Wikidata（なければ Nominatim）で位置を取る
//    場所が分からない書き方（「Sans localité précise」）は空にさせる
import { generateObject } from "@advent/ai";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { z } from "zod";
import { lookup, makeGazetteer } from "../lib/gazetteer.js";
import { locate, saveCache } from "../lib/geocoder.js";

const dir = new URL("../", import.meta.url);
type V = { pid: string; name: string; modern: string };
const visits: V[] = JSON.parse(readFileSync(new URL("data/visits.json", dir), "utf8"));
const geo: Record<string, { modern: { lat: number; lon: number } | null }> = JSON.parse(readFileSync(new URL("data/geo.json", dir), "utf8"));
const specimens: { lat: number | null; locality: string | null; island: string | null; country: string | null }[] = JSON.parse(readFileSync(new URL("data/specimens.json", dir), "utf8"));
const gaz = makeGazetteer(
  visits.flatMap((x) => {
    const h = geo[`${x.pid}|${x.name}`]?.modern;
    return h ? [{ names: [x.name, x.modern.split(",")[0]], lat: h.lat, lon: h.lon, modern: x.modern }] : [];
  }),
);

export type Place = { lat: number; lon: number; modern: string; via: "gazetteer" | "ai" } | null;
const outPath = new URL("data/specimen-places.json", dir);
const out: Record<string, Place> = existsSync(outPath) ? JSON.parse(readFileSync(outPath, "utf8")) : {};
const keyOf = (s: { locality: string | null; island: string | null; country: string | null }) => `${s.locality ?? ""}|${s.island ?? ""}|${s.country ?? ""}`;

const todo = new Map<string, { locality: string; country: string }>();
for (const s of specimens) {
  if (s.lat || !s.locality) continue;
  const k = keyOf(s);
  if (k in out) continue;
  const g = lookup(gaz, `${s.locality} ${s.island ?? ""}`);
  if (g) out[k] = { lat: g.lat, lon: g.lon, modern: g.modern, via: "gazetteer" };
  else todo.set(k, { locality: `${s.locality}${s.island ? ` (${s.island})` : ""}`, country: s.country ?? "" });
}
console.error(`地名の一覧で引けた：${Object.values(out).filter((x) => x?.via === "gazetteer").length} 種類。AI に直させる：${todo.size} 種類`);

const Schema = z.object({
  items: z.array(
    z.object({
      i: z.number().int(),
      modern: z.string().describe("今の地名（英語。Wikidata で引ける形。例：Santiago Island, Cape Verde → Santiago）。場所が分からない書き方なら空"),
      country: z.string().describe("今の国（英語）。分からなければ空"),
      kind: z.enum(["port", "town", "island", "archipelago", "river", "mountain", "region", "other"]),
    }),
  ),
});
const SYSTEM = `ダーウィンがビーグル号の航海（1831〜1836 年）で集めた標本の、採集地の書き方（当時のつづり・略し方）を、今の地名と国に直す係です。
例：「Cape de Verd I.」→ Cape Verde（archipelago）、「St. Jago; Cape Verde Islands」→ Santiago（island, Cape Verde）、「James Isd.」→ Santiago Island（Ecuador）、
「Keeling Islands, E. Indies」→ Cocos (Keeling) Islands（Australia）、「C. Negro, Sts. of Magellan」→ Cape Negro（Chile）。
国だけ・大陸だけ・「場所の記載なし」のように場所が分からないものは modern を空にする。`;
const list = [...todo];
for (let k = 0; k < list.length; k += 50) {
  const batch = list.slice(k, k + 50);
  const r = await generateObject({
    label: "darwin-voyage-map/specimen-place",
    system: SYSTEM,
    prompt: JSON.stringify(batch.map(([, v], i) => ({ i, locality: v.locality, country: v.country }))),
    schema: Schema,
    maxTokens: 6000,
  });
  for (const it of r.items) {
    const e = batch[it.i];
    if (!e) continue;
    const h = it.modern ? await locate(it.modern, it.country, it.kind) : null;
    out[e[0]] = h ? { lat: h.lat, lon: h.lon, modern: it.modern, via: "ai" } : null;
  }
  writeFileSync(outPath, JSON.stringify(out, null, 1));
  saveCache();
  console.error(`  ${Math.min(k + 50, list.length)} / ${list.length}`);
}
writeFileSync(outPath, JSON.stringify(out, null, 1));
const vals = Object.values(out);
console.error(`採集地 ${vals.length} 種類：一覧で ${vals.filter((x) => x?.via === "gazetteer").length}・AI＋Wikidata で ${vals.filter((x) => x?.via === "ai").length}・位置なし ${vals.filter((x) => !x).length}`);
