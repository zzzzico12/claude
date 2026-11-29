// 選んだ探査機の解説（AI）。質問と同じ事実（factsFor）だけをもとに、4つの見出しで書かせる
// 探査機ごと・言語ごとに1日1回だけ作り、みんなで使い回す（今の距離が1日で少しずつ変わるため、日ごとに作り直す）
import { generateObject } from "@advent/ai";
import { z } from "zod";
import { factsFor, unmatchedNumbers, type Lang } from "./ask.js";
import type { Craft } from "./craft.js";
import type { Now } from "./now.js";

// 返す形の説明も、その言語で書く（Day09：説明が日本語だと、英語の画面でも日本語で書いてしまった）
const schemaFor = (lang: Lang) =>
  lang === "ja"
    ? z.object({
        overview: z.string().describe("どんな探査機か。何のために打ち上げられたか（2〜3文）"),
        journey: z.string().describe("これまでの旅。近づいた天体と節目を、時間の順に（3〜5文）"),
        now: z.string().describe("いまどこにいて、電波がどれくらいで届くか（2〜3文）"),
        ahead: z.string().describe("これから。NASA・JAXA の説明にあることだけ。なければ、遠ざかり続けていることだけを書く（1〜2文）"),
      })
    : z.object({
        overview: z.string().describe("What the spacecraft is and why it was launched (2-3 sentences)"),
        journey: z.string().describe("The journey so far: the bodies it passed and its milestones, in order (3-5 sentences)"),
        now: z.string().describe("Where it is now and how long its radio signal takes (2-3 sentences)"),
        ahead: z.string().describe("What lies ahead, only from NASA's or JAXA's statements; otherwise just that it keeps moving (1-2 sentences)"),
      });

export type Guide = z.infer<ReturnType<typeof schemaFor>>;

const SYSTEM: Record<Lang, string> = {
  ja: `あなたは、宇宙探査機の旅を、子どもにもわかるように紹介する案内役です。博物館の展示の解説のように書きます。
- 渡された facts（JPL Horizons からコードで計算した事実と、NASA・JAXA の説明 nasaStatements）だけをもとに書く。facts にないこと（観測の成果の中身・電池の残り・今後の予定など）は書かない
- nasaStatements を使うときは「NASA によると」「JAXA によると」と添える
- 数字は facts にある数字をそのまま使う。計算し直したり、新しい数字を作ったりしない（「約」をつけるのはよい）
- 電波の時間は oneWayRadioTime・roundTripRadioTime の書き方を、地球からの距離は distanceFromEarth の書き方をそのまま使う
- 最接近の距離（distanceKmFromCenter）は天体の中心からの距離なので、「中心から」と書く
- 日付は「1979年3月5日」、大きな数は「348,487 km」のように書く。「facts によると」とは書かない
- やさしい日本語で。見出しは書かない`,
  en: `You introduce space probe journeys so that a child can follow, like a museum exhibit label.
- Write only from the facts given (computed by code from JPL Horizons, plus NASA's and JAXA's statements in nasaStatements). Do not add anything not in the facts (science results, battery life, future plans).
- When using nasaStatements, say "according to NASA" or "according to JAXA".
- Use numbers exactly as they appear in the facts. Do not recalculate or invent numbers ("about" is fine).
- Use oneWayRadioTime, roundTripRadioTime and distanceFromEarth exactly as written.
- Closest-approach distances (distanceKmFromCenter) are measured from the body's center; say so.
- Write dates like "March 5, 1979" and large numbers with commas ("348,487 km"). Never write "according to the facts".
- Plain English. No headings.`,
};

export async function writeGuide(c: Craft, now: Now, lang: Lang): Promise<{ guide: Guide; unmatched: string[] }> {
  const facts = factsFor(c, now, lang);
  const guide = await generateObject({
    label: "where-is-voyager/guide",
    system: SYSTEM[lang],
    prompt: `${lang === "ja" ? "日本語で書いてください。" : "Write in English."}\nfacts:\n${JSON.stringify(facts, null, 1)}`,
    schema: schemaFor(lang),
    maxTokens: 1500,
  });
  return { guide, unmatched: unmatchedNumbers(Object.values(guide).join("\n"), facts) };
}
