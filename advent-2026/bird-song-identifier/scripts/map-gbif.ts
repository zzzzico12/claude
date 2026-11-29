// BirdNET+ の鳥の学名を、GBIF の「認められた種」の番号（acceptedUsageKey）に結びつける（pnpm map-gbif、一度だけ）
// 学名は分類の考え方で違うことがある（ウグイス：BirdNET は Horornis diphone、GBIF は Cettia diphone）。
// 名前どうしで比べると東京の記録の約3割が合わなかったので、GBIF の種の番号で比べる
// GBIF の /v1/species/match に1種ずつ聞く（約9,800回。5つずつ並べて聞く）→ lib/gbif-keys.json（約300KB、Git に入れる）
import { existsSync, readFileSync, writeFileSync } from "node:fs";

const UA = "advent-calendar-demo/bird-song-identifier (non-commercial; https://github.com/zzzzico12/claude)";
const labels = JSON.parse(readFileSync("public/model/labels.json", "utf8")) as [string, string, string, string][];
const birds = [...new Set(labels.filter((l) => l[3] === "Aves").map((l) => l[0]))];
const CACHE = "data/gbif-match.json";
const done: Record<string, { key: number | null; match: string; name?: string }> = existsSync(CACHE) ? JSON.parse(readFileSync(CACHE, "utf8")) : {};

async function match(name: string) {
  const res = await fetch(`https://api.gbif.org/v1/species/match?name=${encodeURIComponent(name)}&class=Aves&strict=false`, { headers: { "User-Agent": UA } });
  if (!res.ok) throw new Error(`GBIF HTTP ${res.status}`);
  const j = (await res.json()) as { matchType: string; rank?: string; usageKey?: number; acceptedUsageKey?: number; speciesKey?: number; scientificName?: string };
  // 種（または亜種）で合ったものだけ。属などで合ったものは使わない
  const ok = j.matchType !== "NONE" && (j.rank === "SPECIES" || j.rank === "SUBSPECIES");
  return { key: ok ? (j.speciesKey ?? j.acceptedUsageKey ?? j.usageKey ?? null) : null, match: `${j.matchType}/${j.rank ?? "-"}`, name: j.scientificName };
}

const todo = birds.filter((b) => !(b in done));
console.log(`鳥 ${birds.length}種（残り ${todo.length}）`);
let n = 0;
for (let i = 0; i < todo.length; i += 5) {
  const part = todo.slice(i, i + 5);
  const rs = await Promise.all(part.map((b) => match(b).catch(() => null)));
  part.forEach((b, k) => rs[k] && (done[b] = rs[k]!));
  n += part.length;
  if (n % 500 < 5) {
    writeFileSync(CACHE, JSON.stringify(done));
    console.log(`  ${n} / ${todo.length}`);
  }
  await new Promise((r) => setTimeout(r, 200));
}
writeFileSync(CACHE, JSON.stringify(done));
const keys: Record<string, number> = {};
for (const [b, m] of Object.entries(done)) if (m.key) keys[b] = m.key;
writeFileSync("lib/gbif-keys.json", JSON.stringify(keys));
const types: Record<string, number> = {};
for (const m of Object.values(done)) types[m.match] = (types[m.match] ?? 0) + 1;
console.log(`GBIF の種の番号がついた鳥：${Object.keys(keys).length} / ${birds.length}`, types);
