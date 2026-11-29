// 結果の説明（AI）。分類（BirdNET+）と絞り込み（GBIF）の結果だけをもとに、やさしく説明する。数字は照合する
// 分類はブラウザの中でしているので、事実（候補・確からしさ・記録の数）は画面から受け取る。受け取った値の形と範囲は確かめる
import { checkNumbers, extractNumbers, generateText } from "@advent/ai";
import { z } from "zod";

export const ExplainInput = z.object({
  month: z.number().int().min(1).max(12),
  /** 場所の名前（地図で選んだときは「緯度・経度」） */
  place: z.string().max(60),
  seconds: z.number().min(0).max(600),
  kept: z
    .array(z.object({ ja: z.string().max(60), sci: z.string().max(80), score: z.number().min(0).max(1), records: z.number().int().min(0).nullable(), heardSeconds: z.array(z.number()).max(60) }))
    .max(8),
  excluded: z
    .array(z.object({ ja: z.string().max(60), sci: z.string().max(80), score: z.number().min(0).max(1), reason: z.enum(["no-record", "not-bird"]) }))
    .max(8),
});
export type ExplainFacts = z.infer<typeof ExplainInput>;

const SYSTEM = `あなたは、録音の鳥の声を聞き分けた結果を、子どもにもわかるように説明する案内役です。
- 渡された facts（BirdNET+ という AI が声から出した確からしさ score、GBIF の観察記録の数 records）だけをもとに書く。facts にない鳥の特徴（色・大きさ・鳴き声の聞きなしなど）は書かない
- score は「確からしさ」（0〜1）。0.5 未満なら「かもしれない」くらいの言い方にする。断定しすぎない
- excluded の reason：no-record は「この場所・この季節には観察記録がないので外した」、not-bird は「鳥以外の生き物の声と判断されたので外した」
- 数字は facts にある数字をそのまま使う（「約」をつけるのはよい）。新しい数字を作らない
- kept が空なら、聞き分けられなかったと言い、もっと鳥の声が大きく入った録音を試すようにすすめる
- 3〜5文。やさしい日本語で`;

export async function explain(f: ExplainFacts): Promise<{ text: string; unmatched: string[] }> {
  const text = await generateText({
    label: "bird-song-identifier/explain",
    system: SYSTEM,
    prompt: `facts:\n${JSON.stringify(f, null, 1)}`,
    maxTokens: 600,
  });
  const allowed = extractNumbers(JSON.stringify(f)).map((n) => n.value);
  const unmatched = checkNumbers(text, allowed, { relTol: 0.01, ignore: (n) => Number.isInteger(n.value) && Math.abs(n.value) <= 12 }).unmatched.map((n) => n.raw);
  return { text, unmatched };
}
