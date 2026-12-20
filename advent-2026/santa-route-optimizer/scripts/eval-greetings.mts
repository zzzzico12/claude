// 評価（あいさつ）：AI が書いた「その国の言葉のメリークリスマス」を、ウィクショナリー（英語版）の「merry Christmas」の訳と比べる
// - ウィクショナリーの訳は評価にだけ使う（画面には出さない。CC BY-SA 4.0）
// - 比べる前に、アクセント記号・アラビア語の母音符号などを外し、小文字にし、記号を除く
// - 同じなら「一致」、単語の半分以上が同じ（空白のない文字は、2 文字ずつの重なりが半分以上）なら「近い」、それ以外は「違う」。ウィクショナリーにない言語は「比べられない」
//
// 使い方：npx tsx scripts/eval-greetings.mts（pnpm eval の中で動く）
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import type { GreetingsFile } from "../lib/greetings.js";

const UA = "advent-2026/santa-route-optimizer (https://github.com/zzzzico12/claude)";
const dir = new URL("../public/data/", import.meta.url);
const cache = new URL("../data/raw/wiktionary-merry-christmas.json", import.meta.url);
if (!existsSync(cache)) {
  const r = await fetch("https://en.wiktionary.org/w/api.php?action=parse&page=merry_Christmas&prop=wikitext&format=json&formatversion=2", { headers: { "User-Agent": UA } });
  writeFileSync(cache, await r.text());
}
const wikitext: string = JSON.parse(readFileSync(cache, "utf8")).parse.wikitext;

// {{t|コード|訳|…}}・{{t+|…}}・{{tt|…}}。[[a|b]] は b、[[a]] は a
const wikt = new Map<string, string[]>();
for (const m of wikitext.matchAll(/\{\{tt?\+?\|([a-z-]+)\|((?:\[\[[^\]]*\]\]|[^|}])+)/g)) {
  const text = m[2].replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, "$1").trim();
  wikt.set(m[1], [...(wikt.get(m[1]) ?? []), text]);
}
// ウィクショナリーの言語コードが違うもの
// （セルビア語・クロアチア語・ボスニア語はセルボ・クロアチア語 sh にまとまっている。中国語は標準中国語 cmn で、繁体字だけ）
const ALIAS: Record<string, string[]> = { zh: ["cmn", "zh"], nb: ["nb", "no"], ms: ["ms", "zsm"], fa: ["fa", "pes"], sr: ["sh"], hr: ["sh"], bs: ["sh"] };

const norm = (s: string) =>
  s
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
const words = (s: string) => new Set(norm(s).split(" ").filter(Boolean));
/** 単語の間に空白のない文字（タイ・ラオ・クメール・ミャンマー・漢字・かな）は、2 文字ずつの重なりで比べる */
const bigrams = (s: string) => {
  const t = norm(s).replace(/\s/g, "");
  return new Set([...t].slice(0, -1).map((c, i) => c + [...t][i + 1]));
};
const dice = (a: Set<string>, b: Set<string>) => (a.size + b.size ? (2 * [...a].filter((x) => b.has(x)).length) / (a.size + b.size) : 0);

const g: GreetingsFile = JSON.parse(readFileSync(new URL("greetings.json", dir), "utf8"));
const rows: { lang: string; name: string; ai: string; ref: string; verdict: string; confident: boolean }[] = [];
for (const [lang, v] of Object.entries(g.languages)) {
  const refs = (ALIAS[lang] ?? [lang]).flatMap((c) => wikt.get(c) ?? []);
  if (!refs.length) {
    rows.push({ lang, name: v.nameJa, ai: v.greeting, ref: "", verdict: "比べられない", confident: v.confident });
    continue;
  }
  const a = norm(v.greeting),
    aw = words(v.greeting);
  let verdict = "違う",
    best = refs[0];
  for (const r of refs) {
    if (norm(r) === a) {
      verdict = "一致";
      best = r;
      break;
    }
    const rw = words(r);
    const noSpace = aw.size === 1 && rw.size === 1;
    const share = noSpace ? dice(bigrams(v.greeting), bigrams(r)) : [...aw].filter((w) => rw.has(w)).length / Math.max(aw.size, rw.size);
    if (share >= 0.5 && verdict !== "近い") {
      verdict = "近い";
      best = r;
    }
  }
  rows.push({ lang, name: v.nameJa, ai: v.greeting, ref: best, verdict, confident: v.confident });
}

const count = (v: string, c?: boolean) => rows.filter((r) => r.verdict === v && (c == null || r.confident === c)).length;
const n = rows.length;
const compared = rows.filter((r) => r.verdict !== "比べられない");
console.log(`## その国の言葉のメリークリスマス（${g.model}）\n`);
console.log(`- 言語 ${n}（国 ${Object.keys(g.countries).length}）。文字の照合で直させた答え ${g.dropped.length}`);
console.log(`- ウィクショナリーの訳と比べられた ${compared.length} 言語：一致 ${count("一致")}・近い ${count("近い")}・違う ${count("違う")}`);
console.log(`- AI が自信ありとした言語：一致 ${count("一致", true)}・近い ${count("近い", true)}・違う ${count("違う", true)}・比べられない ${count("比べられない", true)}`);
console.log(`- AI が自信なしとした言語：一致 ${count("一致", false)}・近い ${count("近い", false)}・違う ${count("違う", false)}・比べられない ${count("比べられない", false)}\n`);
console.log("| 言語 | AI | ウィクショナリー | 比べた結果 | AI の自信 |\n| --- | --- | --- | --- | --- |");
for (const r of rows.sort((a, b) => ["違う", "近い", "比べられない", "一致"].indexOf(a.verdict) - ["違う", "近い", "比べられない", "一致"].indexOf(b.verdict)))
  console.log(`| ${r.name}（${r.lang}） | ${r.ai} | ${r.ref || "—"} | ${r.verdict} | ${r.confident ? "あり" : "なし"} |`);
