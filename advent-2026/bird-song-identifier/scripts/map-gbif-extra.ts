// BirdNET+ の種と、GBIF の種の番号の「2つ目の結びつけ」（pnpm map-gbif-extra、一度だけ）
// map-gbif.ts で学名どおりに結びつけても、分類の考え方の違いで、GBIF の記録が別の学名・別の番号で付いていることがある
//   - 属の付け替え：イカルチドリ（GBIF Charadrius placidus・BirdNET Thinornis placidus）、ツミ（Accipiter gularis・Tachyspiza gularis）
//   - 種を分けるかどうか：シジュウカラ（GBIF は日本の Parus minor、BirdNET はまとめて Parus cinereus）
// そのままだと「この場所・季節に記録なし」として正しい答えを外してしまう（日本の GBIF の記録の約2%）
// そこで、世界の GBIF で記録がある鳥のうち、BirdNET の番号と合わないものについて、GBIF の英名を聞き、
//   1. 英名がまったく同じ BirdNET の種
//   2. 種小名（学名の2つ目）が同じで、英名の最後の単語（Plover・Tit など）が同じ BirdNET の種
//   3. 手で決めたもの（下の MANUAL。種を分けるかどうかの違い）
// に結びつける → lib/gbif-extra.json（BirdNET の学名 → 追加の GBIF の種の番号）
import { existsSync, readFileSync, writeFileSync } from "node:fs";

const UA = "advent-calendar-demo/bird-song-identifier (non-commercial; https://github.com/zzzzico12/claude)";
const labels = JSON.parse(readFileSync("public/model/labels.json", "utf8")) as [string, string, string, string][];
const keys = JSON.parse(readFileSync("lib/gbif-keys.json", "utf8")) as Record<string, number>;
const birds = labels.filter((l) => l[3] === "Aves");
const known = new Set(Object.values(keys));

// 種を分けるかどうかの違い（GBIF の学名 → BirdNET の学名）。日本でよく記録がある鳥を、GBIF と BirdNET の英名・分布を見て決めた
const MANUAL: Record<string, string> = {
  "Parus minor": "Parus cinereus", // シジュウカラ（Japanese Tit）。BirdNET は Cinereous Tit にまとめている
  "Emberiza personata": "Emberiza spodocephala", // アオジ（Masked Bunting）。BirdNET は Black-faced Bunting にまとめている
  "Accipiter gentilis": "Astur gentilis", // オオタカ。属の付け替えで、英名も Northern / Eurasian Goshawk と違う
  "Parus varius": "Sittiparus varius", // ヤマガラ。GBIF に英名がない
};

const get = async (url: string) => {
  const r = await fetch(url, { headers: { "User-Agent": UA } });
  if (!r.ok) throw new Error(`GBIF HTTP ${r.status}`);
  return r.json();
};
const norm = (s: string) => s.toLowerCase().replace(/[^a-z ]/g, "").trim();
const lastWord = (s: string) => norm(s).split(" ").pop() ?? "";

// 世界で記録がある鳥の種の番号（記録の多い順に 15,000 まで）
const CACHE = "data/gbif-world-species.json";
let world: { key: number; count: number }[];
if (existsSync(CACHE)) world = JSON.parse(readFileSync(CACHE, "utf8"));
else {
  const j = await get("https://api.gbif.org/v1/occurrence/search?taxonKey=212&limit=0&facet=speciesKey&facetLimit=15000");
  world = j.facets[0].counts.map((c: { name: string; count: number }) => ({ key: Number(c.name), count: c.count }));
  writeFileSync(CACHE, JSON.stringify(world));
}
const unmatched = world.filter((w) => !known.has(w.key));
console.log(`GBIF で記録がある鳥 ${world.length}種のうち、BirdNET の番号と合わないもの ${unmatched.length}種`);

const DETAIL = "data/gbif-species-detail.json";
const detail: Record<number, { name: string; en: string }> = existsSync(DETAIL) ? JSON.parse(readFileSync(DETAIL, "utf8")) : {};
const todo = unmatched.filter((u) => !(u.key in detail));
for (let i = 0; i < todo.length; i += 5) {
  await Promise.all(
    todo.slice(i, i + 5).map(async (u) => {
      try {
        const s = await get(`https://api.gbif.org/v1/species/${u.key}`);
        let en = s.vernacularName ?? "";
        // 英名がないときは、英語の名前の一覧から
        if (!en) {
          const v = await get(`https://api.gbif.org/v1/species/${u.key}/vernacularNames?limit=50`);
          en = v.results?.find((x: { language: string }) => x.language === "eng")?.vernacularName ?? "";
        }
        detail[u.key] = { name: s.canonicalName ?? s.scientificName ?? "", en };
      } catch {
        // とばす
      }
    }),
  );
  if (i % 250 === 0) {
    writeFileSync(DETAIL, JSON.stringify(detail));
    console.log(`  ${i} / ${todo.length}`);
  }
  await new Promise((r) => setTimeout(r, 200));
}
writeFileSync(DETAIL, JSON.stringify(detail));

const byEn = new Map<string, string[]>();
const byEpithet = new Map<string, [string, string][]>();
for (const [sci, en] of birds) {
  byEn.set(norm(en), [...(byEn.get(norm(en)) ?? []), sci]);
  const ep = sci.split(" ")[1] ?? "";
  byEpithet.set(ep, [...(byEpithet.get(ep) ?? []), [sci, en]]);
}
const extra: Record<string, number[]> = {};
const how: Record<string, number> = { manual: 0, english: 0, epithet: 0, none: 0 };
const add = (sci: string, key: number) => ((extra[sci] ??= []).includes(key) ? 0 : extra[sci].push(key));
for (const u of unmatched) {
  const d = detail[u.key];
  if (!d) continue;
  if (MANUAL[d.name]) {
    add(MANUAL[d.name], u.key);
    how.manual++;
    continue;
  }
  const sameEn = d.en ? byEn.get(norm(d.en)) : undefined;
  if (sameEn?.length === 1) {
    add(sameEn[0], u.key);
    how.english++;
    continue;
  }
  const ep = d.name.split(" ")[1] ?? "";
  const cands = (byEpithet.get(ep) ?? []).filter(([, en]) => d.en && lastWord(en) === lastWord(d.en));
  if (cands.length === 1) {
    add(cands[0][0], u.key);
    how.epithet++;
    continue;
  }
  how.none++;
}
writeFileSync("lib/gbif-extra.json", JSON.stringify(extra));
console.log(`追加の結びつけ：${Object.keys(extra).length}種`, how);
for (const n of ["Parus cinereus", "Thinornis placidus", "Tachyspiza gularis", "Astur gentilis", "Anarhynchus mongolus", "Thinornis dubius", "Sittiparus varius", "Poecile montanus"]) console.log(" ", n, extra[n] ?? "-");
