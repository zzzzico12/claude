// 「昔ここには何があったか」を AI が語る
//
// - 材料は、地図の中心の近くの Wikipedia 記事（英語版）と Wikidata の年だけ。地図の年に「あったか」はコードが決めて渡す
// - AI は文ごとに、もとにした記事と「記事の文そのまま」（英語の引用）を付ける（構造化出力）
// - コードで照合：① 引用が記事の本文にそのままあるか ② 語りに出てくる数字（年など）が、材料の中にあるか
import { checkNumbers, generateObject } from "@advent/ai";
import { z } from "zod";
import { statusAt, type Place, type Status } from "./wiki.js";

export interface Material {
  id: number;
  title: string;
  titleJa: string | null;
  dist: number;
  status: Status;
  built: number | null;
  gone: number | null;
  kinds: string[];
  extract: string;
  url: string;
}

const STATUS_JA: Record<Status, string> = {
  "then-and-now": "地図の年にもあり、今もある",
  "then-only": "地図の年にはあったが、今はない（Wikidata のなくなった年、または記事の本文から）",
  after: "地図の年より後にできた",
  "gone-before": "地図の年より前になくなった",
  unknown: "できた年が分からない",
};

/** 語りの材料を選ぶ：地図の年にあったもの（今もある・今はない）を優先し、近い順に最大 k 件 */
export function pickMaterials(places: Place[], mapYear: number, k = 8): Material[] {
  const rank: Record<Status, number> = { "then-only": 0, "then-and-now": 0, unknown: 1, after: 2, "gone-before": 3 };
  return places
    .filter((p) => p.extract.length > 80)
    .map((p) => ({ p, s: statusAt(p, mapYear) }))
    .filter(({ s }) => s !== "gone-before")
    .sort((a, b) => rank[a.s] - rank[b.s] || a.p.dist - b.p.dist)
    .slice(0, k)
    .map(({ p, s }) => ({
      id: p.pageid,
      title: p.title,
      titleJa: p.titleJa,
      dist: p.dist,
      status: s,
      built: p.built,
      gone: p.gone,
      kinds: p.kinds.slice(0, 3),
      extract: p.extract,
      url: p.url,
    }));
}

const Schema = z.object({
  headline: z.string().describe("この場所の昔を一言で（20 字くらい）"),
  sentences: z
    .array(
      z.object({
        text: z.string().describe("日本語の 1 文。です・ます調"),
        source: z.number().int().describe("もとにした記事の id。記事にもとづかない文（地図の年の紹介など）は 0"),
        quote: z.string().describe("もとにした記事の英文を、そのまま写した部分（1 文か句。省略は ... ）。source が 0 なら空"),
      }),
    )
    .describe("4〜7 文"),
});
export type Story = z.infer<typeof Schema>;

const SYSTEM = `古地図を見ながら街を歩く人に、「地図の年ごろ、このあたりに何があったか」を話すガイドです。
- 材料は渡された Wikipedia の記事だけ。記事に書いていないこと（建物の様子・人の暮らしの想像・数字）は足さない
- 「地図の年にあったか」は、各記事の status（コードが Wikidata の年から決めたもの）に従う。status が「地図の年より後にできた」ものは、「まだなかった」「のちに〜ができる」としてだけ触れてよい
- 地図の年より後の出来事は「のちに」「その後」と時の順をはっきりさせる
- 文ごとに、もとにした記事の id と、記事の英文をそのまま写した引用を付ける。訳したり言い換えたりした英文は引用にしない
- 地名・建物名は、日本語の題名があればそれを使い、なければカタカナか英語のまま
- 4〜7 文。最初の文で地図の年と場所を紹介し、今も残っているものと、なくなったものの両方に触れる`;

export interface StoryResult {
  story: Story;
  materials: Material[];
  /** 引用が記事に見つからなかった文の番号 */
  badQuotes: number[];
  /** 材料にない数字 */
  unmatchedNumbers: string[];
}

export function quoteFound(quote: string, text: string): boolean {
  const n = (s: string) =>
    s
      .normalize("NFKC")
      .replace(/[“”"’‘']/g, "")
      .replace(/\s+/g, " ")
      .toLowerCase()
      .trim();
  const t = n(text);
  const parts = n(quote)
    .split(/\s*(?:\.\.\.|…+)\s*/)
    .map((p) => p.replace(/^[.,;:]+|[.,;:]+$/g, "").trim())
    .filter((p) => p.length >= 8);
  return parts.length > 0 && parts.every((p) => t.includes(p));
}

/** 材料に出てくる数字（記事の本文・Wikidata の年・地図の年・距離） */
export function allowedNumbers(materials: Material[], mapYear: number, mapTitle = ""): number[] {
  const out = new Set<number>([mapYear, 2026]);
  // 古地図の題名（「W. 130th St. … に囲まれた区画」）の数字も材料
  for (const x of mapTitle.matchAll(/\d[\d,]*(?:\.\d+)?/g)) out.add(Number(x[0].replace(/,/g, "")));
  for (const m of materials) {
    for (const v of [m.built, m.gone, m.dist]) if (v != null) out.add(v);
    // 本文と題名（「57th Street station」の 57 など）の数字
    for (const t of [m.extract, m.title, m.titleJa ?? ""]) for (const x of t.matchAll(/\d[\d,]*(?:\.\d+)?/g)) out.add(Number(x[0].replace(/,/g, "")));
  }
  // 「1900 年代」「19 世紀」のような言い方の数字
  out.add(Math.floor(mapYear / 10) * 10);
  out.add(Math.floor(mapYear / 100) + 1);
  return [...out];
}

export function verify(story: Story, materials: Material[], mapYear: number, mapTitle = "") {
  const byId = new Map(materials.map((m) => [m.id, m]));
  const badQuotes: number[] = [];
  story.sentences.forEach((s, i) => {
    if (!s.source) return;
    const m = byId.get(s.source);
    if (!m || !quoteFound(s.quote, m.extract)) badQuotes.push(i);
  });
  const allowed = allowedNumbers(materials, mapYear, mapTitle);
  const text = [story.headline, ...story.sentences.map((s) => s.text)].join("\n");
  // 「1 つ」「2 階」など小さい数は照合しない（10 以下）
  const r = checkNumbers(text, allowed, { relTol: 0, ignore: (n) => Math.abs(n.value) <= 10 });
  return { badQuotes, unmatchedNumbers: r.unmatched.map((u) => u.raw) };
}

export async function tellStory(places: Place[], mapYear: number, mapTitle: string): Promise<StoryResult> {
  const materials = pickMaterials(places, mapYear);
  if (!materials.length) throw new Error("近くに使える Wikipedia の記事がありません");
  const prompt = JSON.stringify({
    mapYear,
    map: mapTitle,
    articles: materials.map((m) => ({
      id: m.id,
      title: m.title,
      titleJa: m.titleJa,
      distanceM: m.dist,
      status: STATUS_JA[m.status],
      built: m.built,
      gone: m.gone,
      kinds: m.kinds,
      text: m.extract,
    })),
  });
  const story = await generateObject({ label: "old-map-walk/story", system: SYSTEM, prompt, schema: Schema, maxTokens: 3000 });
  return { story, materials, ...verify(story, materials, mapYear, mapTitle) };
}
