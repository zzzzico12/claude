// 本文から、ダーウィン（ビーグル号）が実際に行った場所を抜き出す（pnpm extract）
//
// - 章をまるごと Claude に渡し（段落の id つき）、行った場所ごとに：本文の書き方の地名・今の名前（英語）・今の国・種類・
//   本文にある日付の文字（そのまま）・年と月・年月の出どころ（本文に書いてある／前後から推定）を答えさせる（構造化出力）
// - コードで照合：地名の文字が段落にそのままあるか・日付の文字が段落にあるか・日付の文字の月と答えの月が合うか・
//   「本文に書いてある」とした年が段落（または章の見出し）にあるか（なければ「推定」に直す）
// - data/extract/<章>.json にキャッシュ（--fresh で作り直す）、まとめて data/visits.json
import { generateObject } from "@advent/ai";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { z } from "zod";
import { findDates } from "../lib/dates.js";
import { parseBook } from "../lib/text.js";

const dir = new URL("../", import.meta.url);
const book = parseBook(readFileSync(new URL("data/src/pg944.txt", dir), "utf8"));
const cacheDir = new URL("data/extract/", dir);
mkdirSync(cacheDir, { recursive: true });

const Visit = z.object({
  pid: z.string().describe("その場所のことを書いた段落の id（例：1-3）"),
  name: z.string().describe("本文の書き方のままの地名（例：Porto Praya、St. Jago、Bahia）"),
  modern: z.string().describe("今の地名（英語。例：Praia、Santiago Island、Salvador）。分からなければ本文の書き方"),
  country: z.string().describe("今の国（英語。海の上なら空）"),
  kind: z.enum(["port", "town", "island", "archipelago", "river", "mountain", "region", "other"]),
  dateText: z.string().describe("その段落に書いてある、ここにいた日付の文字（そのまま写す。例：16th of January, 1832／April 8th）。なければ空"),
  year: z.number().int().nullable().describe("ここにいた年（1831〜1836）。分からなければ null"),
  month: z.number().int().nullable().describe("ここにいた月（1〜12）。分からなければ null"),
  dateBasis: z.enum(["text", "context", "unknown"]).describe("年月の出どころ：text＝その段落に年と月が書いてある、context＝前後の段落や章の流れから推定、unknown＝分からない"),
});
const Schema = z.object({ visits: z.array(Visit) });
export type Visit = z.infer<typeof Visit> & { chapter: number; checks: string[] };

const SYSTEM = `ダーウィン『ビーグル号航海記』（1845 年の第 2 版）の 1 章から、ダーウィンまたはビーグル号が「実際に行った場所」を抜き出す係です。
- 行った場所だけ。比べるために名前を出しただけの場所（「ヨーロッパでは…」）、人から聞いただけの場所、昔の歴史の話の場所は入れない
- 港・町・島・川・山など、地図に点で置けるものを優先する。大きな地域（Patagonia など）は、ほかに点がない場合だけ
- 同じ場所が何段落にも出るときは、着いた・その場所のことを最もよく書いた段落で 1 つ（2 回目に訪れた別の時期なら別に入れる）
- 本文は地域ごとにまとめ直されていて、本文の順と旅の順がちがうことがある。年月は、その段落に書いてあればそれ、なければ前後の段落・章の流れから考える（航海は 1831 年 12 月〜1836 年 10 月）。第 2 版を書いた 1845 年や、文献・歴史の年は使わない
- 地名と日付の文字は、本文からそのまま写す（言い換えない）`;

const all: Visit[] = [];
for (const ch of book) {
  const f = new URL(`${ch.n}.json`, cacheDir);
  let visits: z.infer<typeof Visit>[];
  if (existsSync(f) && !process.argv.includes("--fresh")) visits = JSON.parse(readFileSync(f, "utf8"));
  else {
    const prompt = `第 ${ch.n} 章「${ch.title}」\n見出し：${ch.synopsis}\n\n` + ch.paragraphs.map((p) => `[${p.id}] ${p.text}`).join("\n\n");
    const r = await generateObject({ label: "darwin-voyage-map/extract", system: SYSTEM, prompt, schema: Schema, maxTokens: 12000 });
    visits = r.visits;
    writeFileSync(f, JSON.stringify(visits, null, 1));
  }
  const byId = new Map(ch.paragraphs.map((p) => [p.id, p.text]));
  const norm = (s: string) => s.replace(/\s+/g, " ").replace(/[’‘]/g, "'").toLowerCase();
  for (const v of visits) {
    const checks: string[] = [];
    const text = byId.get(v.pid);
    if (!text) checks.push("段落がない");
    else {
      if (!norm(text).includes(norm(v.name))) checks.push("地名が段落にない");
      if (v.dateText) {
        if (!norm(text).includes(norm(v.dateText))) checks.push("日付の文字が段落にない");
        else {
          const d = findDates(v.dateText)[0];
          if (d && v.month && d.m !== v.month) checks.push(`月が合わない（文字は ${d.m} 月）`);
          if (d?.y && v.year && d.y !== v.year) checks.push(`年が合わない（文字は ${d.y} 年）`);
        }
      }
      // 「本文に書いてある」とした年が、段落にも章の見出しにもなければ「推定」に直す
      if (v.dateBasis === "text" && v.year && !text.includes(String(v.year)) && !(v.dateText && v.dateText.includes(String(v.year)))) {
        checks.push("年は段落にない（推定に直した）");
        v.dateBasis = "context";
      }
    }
    if (v.year != null && (v.year < 1831 || v.year > 1836)) checks.push("航海の年ではない");
    all.push({ ...v, chapter: ch.n, checks });
  }
  console.error(`第 ${ch.n} 章：${visits.length} か所`);
}
writeFileSync(new URL("data/visits.json", dir), JSON.stringify(all, null, 1));
const bad = all.filter((v) => v.checks.some((c) => !c.includes("推定に直した")));
console.error(`合わせて ${all.length} か所。照合で引っかかった ${bad.length}`);
for (const b of bad.slice(0, 15)) console.error(`  ${b.pid} ${b.name}：${b.checks.join("・")}`);
