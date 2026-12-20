// 配った町に浮かべる「その国の言葉のメリークリスマス」を前もって作る
//
// 1. 国 → 言語：Unicode CLDR の territoryInfo（国ごとの言語と話す人の割合・公用語か）から、公用語のうちいちばん話す人の多い言語をコードで決める
// 2. 言語 → 文字：CLDR の likelySubtags（例：am → am-Ethi-ET。アムハラ語はエチオピア文字）
// 3. あいさつ：言語ごとに Claude に書かせる（その言語の文字で・ローマ字の読みつき）
// 4. 照合：あいさつの文字の 8 割以上が、その言語の文字か（アラビア語なのにラテン文字、などを外す）。合わなければ 1 回だけ直させる
//
// 使い方：pnpm greetings   → public/data/greetings.json
// 評価（ウィクショナリーの訳と比べる）は scripts/eval-greetings.mts
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { z } from "zod";
import { generateObject, resolveModel } from "@advent/ai";
import { scriptShare, type GreetingsFile } from "../lib/greetings.js";
import type { StopsFile } from "../lib/data.js";

const UA = "advent-2026/santa-route-optimizer (https://github.com/zzzzico12/claude)";
const raw = new URL("../data/raw/cldr/", import.meta.url);
const dir = new URL("../public/data/", import.meta.url);
const CLDR = "https://raw.githubusercontent.com/unicode-org/cldr-json/main/cldr-json/";
const FILES: Record<string, string> = {
  "territoryInfo.json": "cldr-core/supplemental/territoryInfo.json",
  "likelySubtags.json": "cldr-core/supplemental/likelySubtags.json",
  "codeMappings.json": "cldr-core/supplemental/codeMappings.json",
  "languages.json": "cldr-localenames-full/main/ja/languages.json",
};
mkdirSync(raw, { recursive: true });
for (const [name, path] of Object.entries(FILES)) {
  if (existsSync(new URL(name, raw))) continue;
  const r = await fetch(CLDR + path, { headers: { "User-Agent": UA } });
  if (!r.ok) throw new Error(`${name}: HTTP ${r.status}`);
  writeFileSync(new URL(name, raw), await r.text());
  await new Promise((ok) => setTimeout(ok, 2000));
}
const load = (n: string) => JSON.parse(readFileSync(new URL(n, raw), "utf8"));
const territoryInfo: Record<string, { languagePopulation?: Record<string, { _populationPercent?: string; _officialStatus?: string }> }> = load("territoryInfo.json").supplemental.territoryInfo;
const likely: Record<string, string> = load("likelySubtags.json").supplemental.likelySubtags;
const codeMappings: Record<string, { _alpha3?: string }> = load("codeMappings.json").supplemental.codeMappings;
const jaNames: Record<string, string> = load("languages.json").main.ja.localeDisplayNames.languages;

// CLDR にない地域（Natural Earth の国コード）は手で決める
const MANUAL: Record<string, string> = { CYN: "tr", SOL: "so", XKX: "sq" };
const a3to2 = Object.fromEntries(Object.entries(codeMappings).flatMap(([k, v]) => (v._alpha3 ? [[v._alpha3, k]] : [])));

/** 国（ISO 3166 の 2 文字）の言語：公用語のうちいちばん話す人の多い言語。公用語の印がなければ、いちばん話す人の多い言語 */
function primaryLanguage(t: string): string | null {
  const langs = territoryInfo[t]?.languagePopulation ?? {};
  const all = Object.entries(langs);
  if (!all.length) return null;
  const official = all.filter(([, v]) => (v._officialStatus ?? "").includes("official"));
  const pool = official.length ? official : all;
  return pool.reduce((a, b) => (Number(b[1]._populationPercent ?? 0) > Number(a[1]._populationPercent ?? 0) ? b : a))[0];
}

const sf: StopsFile = JSON.parse(readFileSync(new URL("stops.json", dir), "utf8"));
const countries: Record<string, string> = {};
for (const iso3 of new Set(sf.stops.map((s) => s.iso3))) {
  const t = a3to2[iso3];
  const l = MANUAL[iso3] ?? (t ? primaryLanguage(t) : null);
  if (l) countries[iso3] = l.split("_")[0];
}
const langs = [...new Set(Object.values(countries))].sort();
/** 言語の文字（ISO 15924。例：Ethi・Arab・Hans） */
const scriptOf = (l: string) => (likely[l] ?? `${l}-Latn`).split("-")[1];
console.error(`国 ${Object.keys(countries).length}・言語 ${langs.length}`);

const SYSTEM = `世界の言語で「メリークリスマス」にあたる、クリスマスのあいさつを書きます。サンタクロースがプレゼントを配った町の上に、その町の言葉で浮かべるためのものです。

決まり：
- greeting：その言語で、ふつうに使われるクリスマスのあいさつ（「Merry Christmas」にあたるもの）。指定した文字（ISO 15924 の文字コード）で書く。短く、ふつう 2〜4 語
- クリスマスを祝う習慣があまりない地域の言語でも、その言語でのクリスマスのあいさつを書く
- roman：ラテン文字以外の言語は、ローマ字の読み（ラテン文字の言語は空でよい）
- 自信がないときは confident を false にする（作り話をしない）`;

const Out = z.object({ items: z.array(z.object({ lang: z.string(), greeting: z.string(), roman: z.string(), confident: z.boolean() })) });

const out: GreetingsFile = { model: resolveModel(), generatedAt: new Date().toISOString().slice(0, 10), countries, languages: {}, dropped: [] };
let todo = langs;
for (let attempt = 1; attempt <= 2 && todo.length; attempt++) {
  const next: string[] = [];
  for (let b = 0; b < todo.length; b += 40) {
    const batch = todo.slice(b, b + 40);
    const prompt =
      (attempt > 1 ? "前の答えは、指定した文字で書かれていなかった。指定した文字で書き直して。\n\n" : "") +
      "言語（言語コード｜日本語の名前｜文字）：\n" +
      batch.map((l) => `- ${l}｜${jaNames[l] ?? l}｜${scriptOf(l)}`).join("\n");
    const res = await generateObject({ system: SYSTEM, prompt, schema: Out, label: "santa-route-optimizer/greetings", maxTokens: 6000 });
    for (const l of batch) {
      const it = res.items.find((x) => x.lang === l);
      const share = it ? scriptShare(it.greeting, scriptOf(l)) : 0;
      if (it && it.greeting.trim() && share >= 0.8) {
        out.languages[l] = { nameJa: jaNames[l] ?? l, script: scriptOf(l), greeting: it.greeting.trim(), roman: it.roman.trim(), confident: it.confident };
      } else {
        out.dropped.push({ lang: l, greeting: it?.greeting ?? "", reason: it ? `指定の文字（${scriptOf(l)}）が ${Math.round(share * 100)}%` : "答えになかった", attempt });
        next.push(l);
      }
    }
    process.stderr.write(".");
  }
  todo = next;
}
writeFileSync(new URL("greetings.json", dir), JSON.stringify(out, null, 1));
console.error(`\nあいさつ ${Object.keys(out.languages).length}/${langs.length}・照合で直させた ${out.dropped.length}・自信なし ${Object.values(out.languages).filter((x) => !x.confident).length}`);
