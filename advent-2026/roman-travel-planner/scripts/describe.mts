// 街ごとの日本語の名前と短い解説（pnpm describe）→ public/data/towns.json（画面用）
//
// - 材料は英語版 Wikipedia の記事の冒頭（古代の街の記事、なければ今の街の記事）と Pleiades の説明
// - Claude が 10 街ずつ、古代の名前・今の名前（日本語）と、ローマ時代の姿を 2 文で書く。画面では前もって書いたものを出すだけ
// - コードで照合：解説の数字が材料にあるか（年・人数・距離など）
// キャッシュは data/descriptions.json（材料が同じなら使い回す）
import { checkNumbers, generateObject } from "@advent/ai";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { z } from "zod";

const UA = "advent-2026/roman-travel-planner (https://github.com/zzzzico12/claude)";
const dir = new URL("../", import.meta.url);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
type Town = { id: string; latin: string; en: string; ja: string; lon: number; lat: number; node: number; links: number; station: boolean; types: string; article: string; desc: string; modEn: string; modJa: string; modArticle: string };
const towns: Town[] = JSON.parse(readFileSync(new URL("data/towns.json", dir), "utf8"));
const LIMIT = Number(process.argv.find((a) => a.startsWith("--limit="))?.split("=")[1] ?? Infinity);

// ---------- 英語版 Wikipedia の冒頭（20 記事ずつ） ----------
const exPath = new URL("data/src/extracts.json", dir);
const extracts: Record<string, string> = existsSync(exPath) ? JSON.parse(readFileSync(exPath, "utf8")) : {};
const titles = [...new Set(towns.flatMap((t) => [t.article, t.modArticle]).filter((x) => x && extracts[x] === undefined))];
for (let k = 0; k < titles.length; k += 20) {
  const batch = titles.slice(k, k + 20);
  const url = `https://en.wikipedia.org/w/api.php?${new URLSearchParams({ action: "query", format: "json", formatversion: "2", prop: "extracts", exintro: "1", explaintext: "1", exlimit: "20", redirects: "1", titles: batch.join("|") })}`;
  let d: { query?: { pages?: { title: string; extract?: string }[]; redirects?: { from: string; to: string }[]; normalized?: { from: string; to: string }[] } } | null = null;
  for (let i = 0; i < 5 && !d; i++) {
    const r = await fetch(url, { headers: { "User-Agent": UA } }).catch(() => null);
    if (r?.ok) d = await r.json();
    else await sleep(5000 * (i + 1));
  }
  if (!d) throw new Error("Wikipedia に届かない");
  const back = new Map<string, string>();
  for (const x of [...(d.query?.normalized ?? []), ...(d.query?.redirects ?? [])]) back.set(x.to, back.get(x.from) ?? x.from);
  for (const t of batch) extracts[t] = "";
  for (const p of d.query?.pages ?? []) {
    const from = back.get(p.title) ?? p.title;
    for (const t of batch) if (t === from || t.replace(/_/g, " ") === from) extracts[t] = (p.extract ?? "").slice(0, 1500);
  }
  if ((k / 20) % 10 === 0) {
    writeFileSync(exPath, JSON.stringify(extracts));
    console.error(`  Wikipedia ${k} / ${titles.length}`);
  }
  await sleep(200);
}
writeFileSync(exPath, JSON.stringify(extracts));

// ---------- Claude で解説 ----------
const Schema = z.object({
  towns: z.array(
    z.object({
      id: z.string(),
      nameJa: z.string().describe("ローマ時代の名前の日本語表記（カタカナ。例：ロンディニウム、マッシリア、ルテティア）。ローマ（Roma）などよく知られた日本語名があればそれ"),
      modernJa: z.string().describe("今の街の日本語の名前（例：ロンドン、マルセイユ）。今は遺跡だけ・ローマ時代と同じ名前なら空文字"),
      text: z.string().describe("ローマ時代の姿を 2 文で（60〜110 字、です・ます調）"),
    }),
  ),
});
type Out = z.infer<typeof Schema>["towns"][number] & { key: string; unmatched: string[] };
const outPath = new URL("data/descriptions.json", dir);
const cache: Record<string, Out> = existsSync(outPath) ? JSON.parse(readFileSync(outPath, "utf8")) : {};

const SYSTEM = `古代ローマの旅行ガイドで、道すがらの街を日本語で短く紹介する係です。
- 材料は、街ごとに渡した英語の文章（Wikipedia の冒頭・Pleiades の説明）だけ。書いていないことは足さない
- ローマ時代にどんな街だったか（植民市・軍団の基地・港・宿場・属州の都など）を中心に 2 文。今の様子は最後に少しだけならよい
- 材料がほとんどない宿場は「〇〇街道の宿場」のように、分かることだけを 1〜2 文で。「材料には〜ない」「詳しいことは分かっていない」のような、書けないことへの言及はしない（読む人は材料を見ていない）
- 数字（年・人数・距離）は材料に書いてあるものだけ。「紀元前 27 年」「2 世紀」のように書く
- 名前のカタカナはラテン語の読みで（Mogontiacum → モゴンティアクム）。日本語の名前のヒントがあれば参考にする`;

const material = (t: Town) => {
  const ex = [t.article, t.modArticle].filter(Boolean).map((a) => extracts[a]).filter(Boolean);
  return [t.desc, ...ex].filter(Boolean).join("\n").slice(0, 2200);
};
const keyOf = (t: Town) => createHash("md5").update(`${t.latin}|${t.en}|${t.modEn}|${t.ja}|${t.modJa}|${material(t)}`).digest("hex").slice(0, 12);
// 中身のない文（「材料には〜ない」「詳しいことは分かっていない」）。前の指示で書かれたものは書き直す
const FILLER = /材料|くわしいこと|詳しいこと|詳しい様子|分かっているのは|伝わっていません|分かりません|わかりません|分かっていません/;
const todo = towns.filter((t) => cache[t.id]?.key !== keyOf(t) || FILLER.test(cache[t.id].text)).slice(0, LIMIT);
console.error(`解説：${towns.length} 街のうち ${todo.length} 街を書く`);

const batches: Town[][] = [];
for (let k = 0; k < todo.length; k += 10) batches.push(todo.slice(k, k + 10));
let done = 0;
async function work(batch: Town[]) {
  const prompt = batch
    .map(
      (t) =>
        `### id=${t.id}\nラテン語（Pleiades）：${t.latin}\n種類：${t.types}${t.station ? "（旅程表に載る宿場）" : ""}\n今の名前（英語）：${t.modEn || t.en || "不明"}\n日本語の名前のヒント：${[t.ja, t.modJa].filter(Boolean).join("・") || "なし"}\n材料：\n${material(t) || "（なし）"}`,
    )
    .join("\n\n");
  const r = await generateObject({ label: "roman-travel-planner/describe", system: SYSTEM, prompt, schema: Schema, maxTokens: 4000 });
  for (const t of batch) {
    const x = r.towns.find((y) => y.id === t.id);
    if (!x) continue;
    const m = material(t);
    const allowed = [...m.matchAll(/\d[\d,]*(?:\.\d+)?/g)].map((v) => Number(v[0].replace(/,/g, "")));
    // 「1 世紀」「2 文」などの小さい数は照合しない
    const nums = checkNumbers(x.text, allowed, { ignore: (n) => Math.abs(n.value) <= 10 });
    cache[t.id] = { ...x, key: keyOf(t), unmatched: nums.unmatched.map((u) => u.raw) };
  }
  writeFileSync(outPath, JSON.stringify(cache, null, 1));
  done += batch.length;
  if (done % 100 < 10) console.error(`  ${done} / ${todo.length}`);
}
// 8 つずつ並べて
for (let k = 0; k < batches.length; k += 8) await Promise.all(batches.slice(k, k + 8).map(work));

// ---------- 画面用 ----------
// 材料にない数字が出た解説は、画面に出さない
const latinName = (s: string) => s.split("/")[0].replace(/[\[\]]/g, "").trim();
const out = towns.map((t) => {
  const c = cache[t.id];
  const ok = c && c.key === keyOf(t) && c.unmatched.length === 0;
  // それでも残る中身のない文は、文ごと外す
  const text = ok ? (c.text.match(/[^。]+。?/g) ?? []).filter((x) => !FILLER.test(x)).join("") : "";
  return { id: t.id, l: latinName(t.latin), e: t.modEn || t.en, j: c?.nameJa || t.ja || t.modJa, m: c?.modernJa ?? "", x: t.lon, y: t.lat, n: t.node, k: t.links, d: text, u: t.article || t.modArticle };
});
writeFileSync(new URL("public/data/towns.json", dir), JSON.stringify(out));
const all = towns.map((t) => cache[t.id]).filter(Boolean);
console.error(`保存：${out.length} 街・解説あり ${out.filter((x) => x.d).length}・材料にない数字で外した ${all.filter((c) => c.unmatched.length).length}・中身のない文が残った ${all.filter((c) => FILLER.test(c.text)).length}`);
