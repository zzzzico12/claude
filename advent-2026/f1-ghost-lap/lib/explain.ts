// 2 人の最速ラップの差を AI に解説させる。数字は lib/compare.ts で計算したものだけを渡し、
// 文章に出てきた数字は元の数字と照合する（合わない数字のある項目は出さない）
import { checkNumbers, generateObject, ignoreYears } from "@advent/ai";
import { z } from "zod";
import { allowedNumbers, facts, type Driver, type Session } from "./compare.js";

const SYSTEM = `あなたは F1 のデータ分析の解説者です。2 人のドライバーの予選の最速ラップを、テレメトリで比べた結果（facts）が渡されます。
どこでタイム差がついたかを、F1 を少し知っている人向けに、日本語で短く解説してください。

- 数字は facts にあるものだけを、そのまま（または桁を丸めて）使う。足し算・引き算などの計算をして新しい数字を作らない
- タイム差は「0.05秒」のように秒で書く。周回タイムそのもの（1:28.197 など）は書かない
- 区間は facts の label（「ターン9」「ターン1〜2」）で呼ぶ
- ブレーキの位置は brake に「m 奥で踏み始めた」とあるときだけ書く。「誤差の範囲」のときは位置の差に触れない
- 差が大きい区間（gainSec が大きいもの）から 3〜5 個を points に選ぶ。各項目の corner には facts の firstTurn を入れ、gainer には速かった方のコード（A か B のコード）を入れる
- 速度の差（最低速度・立ち上がりの速度）から、なぜ差がついたか（突っ込み・コーナーの速さ・立ち上がり）を一言で添える。データにない推測（タイヤ・風・ミス）は書かない
- headline は 1 文で全体のまとめ（どちらがどこで稼いだか）
- 敬体（です・ます）で書く。Markdown は使わない`;

const Schema = z.object({
  headline: z.string(),
  points: z.array(z.object({ corner: z.number().int(), gainer: z.string(), text: z.string() })),
});
export type Explanation = z.infer<typeof Schema>;

export interface ExplainResult extends Explanation {
  /** 照合で合わなかった数字（その項目は外した） */
  dropped: { text: string; unmatched: string[] }[];
}

// コーナー番号・ギア・「1つ目」などの小さな整数は照合しない
const ignore = (n: { value: number; raw: string }) => ignoreYears(n as never) || (Number.isInteger(n.value) && Math.abs(n.value) <= 20 && !n.raw.includes("."));

export async function explain(session: Session, a: Driver, b: Driver): Promise<ExplainResult> {
  const f = facts(session, a, b);
  const allowed = allowedNumbers(f);
  const out = await generateObject({
    label: "f1-ghost-lap/explain",
    system: SYSTEM,
    prompt: `facts:\n${JSON.stringify(f, null, 1)}`,
    schema: Schema,
    maxTokens: 2000,
  });
  const dropped: ExplainResult["dropped"] = [];
  const check = (text: string) => checkNumbers(text, allowed, { relTol: 0.01, ignore }).unmatched.map((n) => n.raw);
  const points = out.points.filter((p) => {
    const u = check(p.text);
    if (u.length) dropped.push({ text: p.text, unmatched: u });
    return u.length === 0;
  });
  const hu = check(out.headline);
  if (hu.length) dropped.push({ text: out.headline, unmatched: hu });
  return { headline: hu.length ? "" : out.headline, points, dropped };
}
