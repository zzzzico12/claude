// 審判（レースコントロール）の文の日本語訳と、ルールの説明
// レースコントロールの英語の定型文（「CAR 22 (TSU) TIME 1:28.123 DELETED - TRACK LIMITS AT TURN 4」など）を、
// Claude に日本語に訳させ、説明が要る用語を用語集から選ばせる。
// - 訳の数字は、もとの英語の文にある数字だけ。名前は、もとの文に出てくる車番の人だけ（lib/rc.ts の rcCheck）
// - ルールの説明の文は AI に書かせない。AI は用語を選ぶだけで、画面には lib/glossary.ts の、人が確かめた文を出す
//   （最初は説明も書かせたが、2026 の「OVERTAKE DISABLED」に、用語集にない作り話の説明を付けた）
// 合わない訳は 1 回だけ直させ、それでも合わなければ訳を出さない（画面には英語だけ出す）
//
// 使い方：pnpm race-control [レースのキー ...]   → public/data/<レース>-rc.json
import { readFileSync, writeFileSync } from "node:fs";
import { z } from "zod";
import { generateObject, resolveModel } from "@advent/ai";
import { glossaryText, RC_GLOSSARY } from "../lib/glossary.js";
import { jaName } from "../lib/names.js";
import { fmtClock, indexRace, leaderLap, type Race } from "../lib/race.js";
import { minorRc, rcCheck, type RcFile, type RcItem } from "../lib/rc.js";

const dir = new URL("../public/data/", import.meta.url);
const index: { id: string }[] = JSON.parse(readFileSync(new URL("index.json", dir), "utf8"));
const args = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const ids = args.length ? args : index.map((r) => r.id);
const BATCH = 40;

const SYSTEM = `あなたは F1 のレースコントロール（審判）の英語の連絡文を、はじめて F1 を見る人にもわかる日本語にします。

決まり：
- ja：連絡文の日本語訳。短く、話し言葉で。車番（CAR 22 など）はドライバーの名前に置きかえる。名前は「車番と名前」の表のカタカナのとおり
- 数字（周・秒・ターン・セクター・ペナルティの秒数・時刻）は、もとの文にあるものだけを使う。計算や言いかえで新しい数字を作らない。ラップタイム「1:28.123」は「1分28秒123」と書く。時刻（TIMED AT 14:32:10 など）は訳さなくてよい
- 時刻（TIMED AT 14:32:10、(17:04:14) など）は訳に書かない
- 「INCIDENT」は「出来事」と訳す（接触とはかぎらない）。「INCIDENT INVOLVING CARS 41 (LIN) AND 10 (GAS)」は「リンドブラッドとガスリーが関わった出来事」
- 「NOTED」は「記録された」、「UNDER INVESTIGATION」は「審議中」、「NO FURTHER INVESTIGATION」「REVIEWED NO FURTHER ACTION」は「おとがめなし」
- 「DOUBLE YELLOW」は「ダブルイエロー」
- terms：その文を読むのに説明が要る用語を、下の用語集の見出しから選ぶ（なくてよい）。用語集にない用語は選ばない。自分で説明は書かない
- 同じ種類の文（「セクター 5 の黄旗」など）が何度も出るときは、terms は最初の 1 回だけ
- 理由や予想は書かない。もとの文にないことを足さない。わからない略語（OVERTAKE など）は、英語のまま残してよい

用語集：
${glossaryText(RC_GLOSSARY)}`;

const Out = z.object({
  items: z.array(z.object({ i: z.number().int(), ja: z.string(), terms: z.array(z.string()).optional() })),
});

for (const id of ids) {
  const race: Race = JSON.parse(readFileSync(new URL(`${id}.json`, dir), "utf8"));
  const ix = indexRace(race);
  const msgs = race.raceControl.filter((m) => m[0] >= -600);
  const items: RcItem[] = msgs.map((m) => ({ t: m[0], lap: Math.max(1, leaderLap(ix, m[0])), text: m[5], ja: null, minor: minorRc(m[5]) }));
  const dropped: RcFile["dropped"] = [];
  const carTable = race.drivers.map((d) => `${d.num} ${d.code} ${jaName(d.code, d.name)}`).join("\n");
  const explained = new Set<string>();

  for (let b = 0; b < items.length; b += BATCH) {
    const batch = items.slice(b, b + BATCH);
    let todo = batch.map((_, k) => b + k);
    let feedback = "";
    for (let attempt = 0; attempt < 2 && todo.length; attempt++) {
      const prompt =
        `レース：${race.title}\n\n車番と名前：\n${carTable}\n\n` +
        (explained.size ? `前の区切りで説明を付けた種類：${[...explained].join("・")}\n\n` : "") +
        (feedback ? `前の答えで、次の訳がもとの文と合わなかった。直して：\n${feedback}\n\n` : "") +
        `連絡文（i｜スタートからの時刻｜英語）：\n` +
        todo.map((k) => `- i=${k}｜${fmtClock(Math.max(0, items[k].t))}｜${items[k].text}`).join("\n");
      let out: z.infer<typeof Out>;
      try {
        out = await generateObject({ system: SYSTEM, prompt, schema: Out, label: "f1-ai-commentary/race-control", maxTokens: 8000 });
      } catch (err) {
        console.error(`${id}: 生成に失敗 ${err}`);
        break;
      }
      const bad: string[] = [];
      const next: number[] = [];
      for (const o of out.items) {
        if (!todo.includes(o.i)) continue;
        const it = items[o.i];
        const c = rcCheck(race, it.text, o.ja, o.terms);
        if (c.ok) {
          it.ja = o.ja;
          if (o.terms?.length) it.terms = o.terms;
        } else {
          bad.push(`- i=${o.i}｜${it.text}｜訳「${o.ja}」｜合わない：${c.reasons.join("、")}`);
          dropped.push({ text: it.text, ja: o.ja, reason: c.reasons.join("、"), attempt: attempt + 1 });
          next.push(o.i);
        }
      }
      // 答えに出てこなかった文も、もう一度
      for (const k of todo) if (!out.items.some((o) => o.i === k) && items[k].ja == null) next.push(k);
      todo = next;
      feedback = bad.join("\n");
    }
    for (const k of batch.map((_, j) => b + j)) if (items[k].terms) explained.add(items[k].text.replace(/\d+/g, "#").slice(0, 30));
    process.stderr.write(".");
  }

  const out: RcFile = { race: id, model: resolveModel(), generatedAt: new Date().toISOString().slice(0, 10), items, dropped };
  writeFileSync(new URL(`${id}-rc.json`, dir), JSON.stringify(out, null, 1));
  const ok = items.filter((x) => x.ja != null).length;
  console.error(`\n${id}: 審判の文 ${items.length}・訳 ${ok}・用語の説明 ${items.filter((x) => x.terms).length}・直させた ${dropped.length}`);
}
