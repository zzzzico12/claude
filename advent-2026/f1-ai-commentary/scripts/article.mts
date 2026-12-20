// 朝刊風の記事：レースの事実をコードで集め（lib/article.ts の raceFacts）、Claude に新聞の 1 面の記事を書かせる
// 数字・名前・最終結果の順位・データにない話を照合し（checkArticle）、合わなければ理由を返して書き直させる（3 回まで）
// 結果の表は AI に書かせず、画面でデータから作る
//
// 使い方：pnpm article [レースのキー ...]   → public/data/<レース>-article.json
import { readFileSync, writeFileSync } from "node:fs";
import { z } from "zod";
import { generateObject, resolveModel } from "@advent/ai";
import { checkArticle, raceFacts, type Article } from "../lib/article.js";
import { detectEvents } from "../lib/events.js";
import { indexRace, type Race } from "../lib/race.js";

const dir = new URL("../public/data/", import.meta.url);
const index: { id: string }[] = JSON.parse(readFileSync(new URL("index.json", dir), "utf8"));
const args = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const ids = args.length ? args : index.map((r) => r.id);
const TRIES = 3;

const SYSTEM = `あなたは日本の新聞の運動部の記者です。F1 の決勝の翌朝の朝刊に載せる記事を書きます。渡された「事実」の一覧だけをもとに書きます。

形：
- headline（主見出し）：15 字以内。体言止め。いちばんのニュースを一言で（例：「フェルスタッペン 雨中の大逆転」）
- subhead（袖見出し）：20 字以内。主見出しを補う（例：「17番手から 赤旗越え今季3勝目」のような形。ただし数字は事実にあるものだけ）
- lead（リード）：100〜150 字。いつ・どこで・誰が・どうした、を 1〜2 文で
- body：3〜5 段落、全部で 500〜700 字。レースの流れを時間の順に。段落は 1 段落 150 字くらいまで
- column：解説者の戦評。title は 12 字以内、text は 150〜200 字。「〜です・ます」で、レースの見どころを振り返る

新聞の書き方：
- 「である」調ではなく、新聞の「〜した」「〜だった」の文体。主語を先に、短い文で
- 数字は算用数字。周回は「43周目」、差は「19.5秒差」
- 見出しは体言止めで、助詞を省いてよい

事実の決まり（必ず守る）：
- 数字は、事実に書いてある値だけを使う。計算して新しい数字（何台抜いた、何秒縮めた、何勝目など）を作らない
- ドライバーの名前は、事実に書いてあるカタカナのとおりに。事実に出てこない人の名前は出さない
- 「〇位」と書くのは、最終結果の順位と、事実に「〇〇が〜して〇位に」と書いてある途中の順位だけ
- 理由や背景（タイヤ・戦略・ミス・マシンの調子・選手の気持ち・シーズンの順位）は、事実に書いていなければ書かない
- セーフティカー・赤旗の原因を言い切らない（「その直前に〇〇がレースを終えている」は、時刻が近いという事実だけ）
- 天気は事実にある「雨が降り始めた」「雨がやんだ」だけ`;

const Out = z.object({
  headline: z.string(),
  subhead: z.string(),
  lead: z.string(),
  body: z.array(z.string()),
  column: z.object({ title: z.string(), text: z.string() }),
});

for (const id of ids) {
  const race: Race = JSON.parse(readFileSync(new URL(`${id}.json`, dir), "utf8"));
  const ix = indexRace(race);
  const events = detectEvents(race, ix);
  const facts = raceFacts(race, ix, events);
  const issues: Article["issues"] = [];
  let ok: z.infer<typeof Out> | null = null;
  let last: z.infer<typeof Out> | null = null;
  let passedAt: number | null = null;
  for (let attempt = 1; attempt <= TRIES && !ok; attempt++) {
    const prompt: string =
      `事実：\n${facts.map((f) => `- ${f}`).join("\n")}` +
      (last && issues.length
        ? `\n\n前に書いた記事：\n${JSON.stringify(last)}\n\nこの記事は、事実と次の点が合わなかった。合わないところだけ直して、全体を書き直して：\n${issues[issues.length - 1].reasons.map((r) => `- ${r}`).join("\n")}`
        : "");
    const out: z.infer<typeof Out> = await generateObject({ system: SYSTEM, prompt, schema: Out, label: "f1-ai-commentary/article", maxTokens: 4000 });
    const all = [out.headline, out.subhead, out.lead, ...out.body, out.column.title, out.column.text].join("\n");
    const reasons = checkArticle(race, ix, facts, all);
    last = out;
    if (reasons.length) issues.push({ attempt, reasons });
    else {
      ok = out;
      passedAt = attempt;
    }
    process.stderr.write(".");
  }
  const a = ok ?? last!;
  const art: Article = { race: id, model: resolveModel(), generatedAt: new Date().toISOString().slice(0, 10), ...a, facts, passedAt, issues };
  writeFileSync(new URL(`${id}-article.json`, dir), JSON.stringify(art, null, 1));
  console.error(`\n${id}: ${passedAt ? `${passedAt} 回目で照合を通った` : "照合を通らなかった（記事は出さない）"}｜${a.headline}｜${a.subhead}`);
}
