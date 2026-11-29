// 質問に答える（AI）。事実（打ち上げ日・最接近・今の距離・電波の時間）はすべてコードで出し、AI は文章だけ。数字は照合する
import { checkNumbers, extractNumbers, generateText, ignoreYears } from "@advent/ai";
import { AU_KM, bodyName, C_KM_S, CRAFT, type Craft } from "./craft.js";
import { CONSTELLATIONS } from "./constellations.js";
import { DESTINATIONS } from "./destinations.js";
import { MILESTONES } from "./milestones.gen.js";
import type { Now } from "./now.js";

import { bigKm, duration, type Lang } from "./format.js";

export type { Lang };

const sig = (x: number, n = 3) => Number(x.toPrecision(n));

export function factsFor(c: Craft, now: Now, lang: Lang) {
  const n = now.rows.find((r) => r.key === c.key);
  const days = Math.floor((Date.parse(now.at) - Date.parse(c.launch)) / 86400_000);
  return {
    spacecraft: c.name[lang],
    launch: c.launch,
    daysSinceLaunch: days,
    yearsSinceLaunch: sig(days / 365.25, 3),
    closestApproaches: MILESTONES.filter((m) => m.craft === c.key).map((m) => ({ body: bodyName(m.body)[lang], date: m.time.slice(0, 10), distanceKmFromCenter: m.km })),
    now: n
      ? {
          asOf: now.at.slice(0, 16) + "Z",
          distanceFromEarth: bigKm(n.earthKm, lang),
          distanceFromEarthKm: sig(n.earthKm, 4),
          distanceFromEarthAu: sig(n.earthKm / AU_KM, 4),
          distanceFromSunAu: sig(n.sunKm / AU_KM, 4),
          oneWayRadioTime: duration(n.lightSec, lang),
          oneWayRadioSeconds: Math.round(n.lightSec),
          roundTripRadioTime: duration(n.lightSec * 2, lang),
          movingAwayFromEarthKmPerSec: sig(n.earthKmPerS, 3),
          // 向かっている方向：地球から見てどの星座の方向にいるか（太陽系の外へまっすぐ飛ぶ探査機では、向かう方向とほぼ同じ）
          constellationSeenFromEarth: CONSTELLATIONS[n.constellation]?.[lang] ?? n.constellation,
          movingAwayFromSunKmPerSec: sig(n.sunKmPerS, 3),
          movingAwayFromSunAuPerYear: sig((n.sunKmPerS * 365.25 * 86400) / AU_KM, 2),
        }
      : null,
    nasaStatements: DESTINATIONS[c.key]?.[lang] ?? [],
    speedOfLightKmPerSec: C_KM_S,
  };
}

const SYSTEM: Record<Lang, string> = {
  ja: `あなたは、宇宙探査機の旅を、子どもにもわかるように説明する案内役です。
- 渡された facts（JPL Horizons などからコードで計算した事実と、NASA の説明 nasaStatements）だけをもとに答える。facts にないこと（探査機の電池の残り・今後の予定・観測の成果など）は「このアプリのデータには入っていません」と言う
- 向かっている方向は、constellationSeenFromEarth（今いる星座の方向）と movingAwayFromSunAuPerYear で答え、nasaStatements があれば「NASA によると」と添える
- 数字は facts にある数字をそのまま使う。計算し直したり、新しい数字を作ったりしない（「約」をつけるのはよい）
- 電波の時間は oneWayRadioTime・roundTripRadioTime の書き方を、地球からの距離は distanceFromEarth（「259億 km」など）の書き方をそのまま使う
- 身近なものへの置き換えは、数字を使わない言い方にする（「1日かけて届く手紙のよう」など）
- 3〜6文。やさしい日本語で`,
  en: `You explain space probe journeys so that a child can follow.
- Answer only from the facts given (computed by code from JPL Horizons, plus NASA's statements in nasaStatements). If the question needs something not in the facts (battery life, future plans, science results), say this app's data does not include it.
- For where it is heading, use constellationSeenFromEarth and movingAwayFromSunAuPerYear, and cite nasaStatements as "according to NASA" when present.
- Use numbers exactly as they appear in the facts. Do not recalculate or invent numbers ("about" is fine).
- Use oneWayRadioTime, roundTripRadioTime and distanceFromEarth exactly as written.
- For familiar comparisons, use wording without new numbers.
- 3-6 sentences. Plain English.`,
};

export async function answer(question: string, c: Craft, now: Now, lang: Lang): Promise<{ text: string; unmatched: string[]; facts: ReturnType<typeof factsFor> }> {
  const facts = factsFor(c, now, lang);
  const text = await generateText({
    label: "where-is-voyager/ask",
    system: SYSTEM[lang],
    prompt: `${lang === "ja" ? "日本語で答えてください。" : "Answer in English."}\nquestion: ${question.slice(0, 300)}\nfacts:\n${JSON.stringify(facts, null, 1)}`,
    maxTokens: 800,
  });
  return { text, unmatched: unmatchedNumbers(text, facts), facts };
}

/** 文章の数字が facts にあるか（年号・10以下の整数は除く。「23時間58分」の数字も facts の文字列から拾う） */
export function unmatchedNumbers(text: string, facts: object): string[] {
  // 日付（2026-11-28）と時刻（23:49）は照合しない
  text = text.replace(/\d{4}-\d{2}-\d{2}(?:[ T]\d{2}:\d{2}Z?)?/g, " ").replace(/\b\d{1,2}:\d{2}\b/g, " ");
  const allowed = extractNumbers(JSON.stringify(facts)).map((n) => n.value);
  for (const v of [...allowed]) allowed.push(-v);
  return checkNumbers(text, allowed, { relTol: 0.01, ignore: (n) => ignoreYears(n) || (Number.isInteger(n.value) && Math.abs(n.value) <= 10) }).unmatched.map((n) => n.raw);
}

export const findCraft = (key: unknown) => CRAFT.find((c) => c.key === key);
