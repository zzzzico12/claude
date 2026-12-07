// 寄港地ごとの日本語の要約（pnpm summarize）→ data/summaries.json
//
// - 材料は、その寄港地の場所を書いた段落（最大 8 段落）。Claude が日本語で 3〜5 文に要約し、文ごとに本文の英文をそのまま引用する
// - 寄港地の日本語の名前も付けさせる（表示用）
// - コードで照合：引用が段落にそのままあるか・語りの数字が材料（段落・寄港地の年月）にあるか
// キャッシュは data/summaries.json（寄港地の段落が同じなら使い回す）
import { checkNumbers, generateObject } from "@advent/ai";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { z } from "zod";
import { parseBook } from "../lib/text.js";
import { quoteFound } from "../lib/quote.js";
import { wordNumbers } from "../lib/numwords.js";

const dir = new URL("../", import.meta.url);
const book = parseBook(readFileSync(new URL("data/src/pg944.txt", dir), "utf8"));
const para = new Map(book.flatMap((c) => c.paragraphs.map((p) => [p.id, p.text] as const)));
type S = { id: number; name: string; asWritten: string; country: string; from: { y: number; m: number }; to: { y: number; m: number }; pids: string[]; points: { name: string }[] };
const { stops }: { stops: S[] } = JSON.parse(readFileSync(new URL("data/stops.json", dir), "utf8"));
const outPath = new URL("data/summaries.json", dir);
const cache: Record<string, Summary> = existsSync(outPath) ? JSON.parse(readFileSync(outPath, "utf8")) : {};

const Schema = z.object({
  nameJa: z.string().describe("寄港地の日本語の名前（今の名前をカタカナなどで。例：リオ・デ・ジャネイロ、ガラパゴス諸島のサン・クリストバル島）"),
  headline: z.string().describe("ここでの出来事を一言で（20 字くらい）"),
  sentences: z
    .array(
      z.object({
        text: z.string().describe("日本語の 1 文。です・ます調"),
        pid: z.string().describe("もとにした段落の id"),
        quote: z.string().describe("その段落の英文を、そのまま写した 1 文か句（省略は ...）"),
      }),
    )
    .describe("3〜5 文"),
});
type Summary = z.infer<typeof Schema> & { key: string; badQuotes: number[]; unmatchedNumbers: string[] };

const SYSTEM = `ダーウィン『ビーグル号航海記』の、ある寄港地の段落を読んで、そこでダーウィンが何を見て、何を考えたかを日本語で紹介する係です。
- 材料は渡した段落だけ。書いていないこと（その後の進化論の話など）は足さない
- 3〜5 文。動物・植物・岩・人々など、具体的に見たものを入れる
- 文ごとに、もとにした段落の id と、その段落の英文をそのまま写した引用（1 文か句）を付ける。訳したり言い換えたりした英文は引用にしない
- 数字（年・距離・高さ・数）は段落に書いてあるものだけ`;

let n = 0;
for (const s of stops) {
  const pids = s.pids.slice(0, 8);
  const key = pids.join(",");
  const material = pids.map((id) => `[${id}] ${para.get(id) ?? ""}`).join("\n\n");
  const r =
    cache[s.id]?.key === key
      ? cache[s.id]
      : await generateObject({
    label: "darwin-voyage-map/summary",
    system: SYSTEM,
    prompt: `寄港地：${s.name}（本文では ${s.asWritten}）・${s.country}・${s.from.y} 年 ${s.from.m} 月${s.to.m !== s.from.m || s.to.y !== s.from.y ? `〜${s.to.y} 年 ${s.to.m} 月` : ""}\nここで出てくる場所：${[...new Set(s.points.map((p) => p.name))].join("、")}\n\n${material}`,
    schema: Schema,
    maxTokens: 3000,
  });
  const badQuotes = r.sentences.map((x, i) => (para.get(x.pid) && quoteFound(x.quote, para.get(x.pid)!) ? -1 : i)).filter((i) => i >= 0);
  // 材料の数：数字・英語のつづりの数（fifty など）・月の名前・寄港地の年月
  const allowed = [s.from.y, s.to.y, s.from.m, s.to.m, ...[...material.matchAll(/\d[\d,]*(?:\.\d+)?/g)].map((m) => Number(m[0].replace(/,/g, ""))), ...wordNumbers(material)];
  const nums = checkNumbers([r.headline, ...r.sentences.map((x) => x.text)].join("\n"), allowed, { relTol: 0.005, ignore: (x) => Math.abs(x.value) <= 10 });
  cache[s.id] = { ...r, key, badQuotes, unmatchedNumbers: nums.unmatched.map((u) => u.raw) };
  writeFileSync(outPath, JSON.stringify(cache, null, 1));
  if (++n % 10 === 0) console.error(`  ${n} 寄港地`);
}
const all = Object.values(cache);
const sent = all.reduce((a, x) => a + x.sentences.length, 0);
console.error(`要約 ${all.length} 寄港地・${sent} 文。引用が本文にない ${all.reduce((a, x) => a + x.badQuotes.length, 0)}・材料にない数字 ${all.reduce((a, x) => a + x.unmatchedNumbers.length, 0)}`);
