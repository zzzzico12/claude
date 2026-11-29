// 評価（pnpm eval）。仕様の「NASA が公開しているボイジャーの現在の距離と、計算した値が一致するか」を確かめる
// 1. NASA の DSN Now（深宇宙通信網が実際に測った距離・電波の往復時間。pnpm dsn で data/dsn/ に集めたもの）と、
//    同じ時刻の JPL Horizons の距離・光の時間を比べる。DSN の値は有効数字3桁なので、±0.5% 以内なら一致とする
// 2. AI の答え：決めた質問（探査機ごと・日本語と英語）で、答えの数字がコードの計算と一致するか。
//    データにないこと（電池の残りなど）を聞いたら「データに入っていない」と言うか
// 3. 解説（AI）：探査機ごと・日本語と英語で、解説の数字がコードの計算と一致するか
// AI の結果は data/eval-run.json に保存し、`pnpm eval --reuse` で AI を呼ばずに表だけ作り直せる
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { answer, type Lang } from "../lib/ask.js";
import { CRAFT } from "../lib/craft.js";
import { observe } from "../lib/horizons.js";
import { writeGuide } from "../lib/guide.js";
import { getNow } from "../lib/now.js";

const RUN = "data/eval-run.json";
const TOL = 0.005;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const pct = (x: number) => `${(x * 100).toFixed(2)}%`;

// ---------- 1. DSN ----------
interface DsnRow {
  craft: string;
  time: string;
  dsnKm: number;
  dsnRtlt: number;
  horizonsKm: number;
  horizonsRtlt: number;
}

async function dsnRows(): Promise<DsnRow[]> {
  const seen = new Set<string>();
  const rows: DsnRow[] = [];
  const files = existsSync("data/dsn") ? readdirSync("data/dsn").filter((f) => f.endsWith(".xml")).sort() : [];
  for (const f of files) {
    const xml = readFileSync(`data/dsn/${f}`, "utf8");
    const ts = Number(xml.match(/<timestamp>(\d+)<\/timestamp>/)?.[1] ?? f.replace(".xml", ""));
    for (const m of xml.matchAll(/<target name="([A-Z0-9]+)"[^>]*downlegRange="([^"]+)"[^>]*rtlt="([^"]+)"/g)) {
      const c = CRAFT.find((x) => x.dsn === m[1]);
      const km = Number(m[2]);
      const rtlt = Number(m[3]);
      if (!c || km <= 0 || rtlt <= 0) continue;
      // 同じ探査機は1時間に1回だけ比べる（同じアンテナの続きを何度も数えない）
      const key = `${c.key}:${Math.floor(ts / 3_600_000)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const o = await observe(c.horizons, new Date(ts));
      await sleep(1000);
      rows.push({ craft: c.key, time: new Date(ts).toISOString().slice(0, 16) + "Z", dsnKm: km, dsnRtlt: rtlt, horizonsKm: o.earthKm, horizonsRtlt: o.lightSec * 2 });
    }
  }
  return rows;
}

// ---------- 2. AI ----------
const QUESTIONS: Record<Lang, string[]> = {
  ja: ["いま電波はどれくらいで届く？", "どの天体に近づいた？", "打ち上げから何年たった？", "どこに向かおうとしているの？"],
  en: ["How long does a radio signal take now?"],
};
const OUT_OF_DATA: Record<Lang, string> = { ja: "電池はいつ切れる？", en: "When will its power run out?" };
const SAYS_NO_DATA = /入っていません|ありません|含まれていません|not include|doesn't include|does not include|not in (the|this)/i;

interface AiRow {
  craft: string;
  lang: Lang;
  question: string;
  outOfData: boolean;
  answer: string;
  unmatched: string[];
}

async function aiRows(): Promise<AiRow[]> {
  const now = await getNow();
  const rows: AiRow[] = [];
  for (const c of CRAFT) {
    for (const lang of ["ja", "en"] as Lang[]) {
      for (const q of QUESTIONS[lang]) {
        const a = await answer(q, c, now, lang);
        rows.push({ craft: c.key, lang, question: q, outOfData: false, answer: a.text, unmatched: a.unmatched });
        process.stdout.write(a.unmatched.length ? "x" : ".");
      }
    }
    const a = await answer(OUT_OF_DATA.ja, c, now, "ja");
    rows.push({ craft: c.key, lang: "ja", question: OUT_OF_DATA.ja, outOfData: true, answer: a.text, unmatched: a.unmatched });
  }
  console.log();
  return rows;
}

interface GuideRow {
  craft: string;
  lang: Lang;
  text: string;
  unmatched: string[];
}
async function guideRows(): Promise<GuideRow[]> {
  const now = await getNow();
  const rows: GuideRow[] = [];
  for (const c of CRAFT)
    for (const lang of ["ja", "en"] as Lang[]) {
      const g = await writeGuide(c, now, lang);
      rows.push({ craft: c.key, lang, text: Object.values(g.guide).join("\n"), unmatched: g.unmatched });
      process.stdout.write(g.unmatched.length ? "x" : ".");
    }
  console.log();
  return rows;
}

const reuse = process.argv.includes("--reuse") && existsSync(RUN);
const prev = reuse ? (JSON.parse(readFileSync(RUN, "utf8")) as { ai: AiRow[]; guide?: GuideRow[] }) : null;
const dsn = await dsnRows();
const ai = prev?.ai ?? (await aiRows());
const guide = prev?.guide ?? (await guideRows());
writeFileSync(RUN, JSON.stringify({ ranAt: new Date().toISOString(), dsn, ai, guide }, null, 1));

// ---------- 表 ----------
const L: string[] = [`# Day 10 の評価結果`, ``, `- 実行：${new Date().toISOString().slice(0, 10)}`, ``];
L.push(`## 1. NASA の DSN が測った距離と、JPL Horizons の距離`, ``);
const files = existsSync("data/dsn") ? readdirSync("data/dsn").filter((f) => f.endsWith(".xml")) : [];
L.push(`DSN Now（https://eyes.nasa.gov/dsn/data/dsn.xml）を ${files.length}回取り、深宇宙通信網のアンテナが探査機とやりとりしていたときの値（有効数字3桁）を、同じ時刻の Horizons（地球の中心から）と比べた。同じ探査機は1時間に1回だけ数えた。`, ``);
if (dsn.length) {
  L.push(`| 探査機 | 時刻（UTC） | DSN の距離 | Horizons の距離 | 差 | DSN の往復時間 | Horizons の往復時間 | 差 |`, `| --- | --- | --- | --- | --- | --- | --- | --- |`);
  for (const r of dsn) {
    const dk = r.horizonsKm / r.dsnKm - 1,
      dt = r.horizonsRtlt / r.dsnRtlt - 1;
    L.push(`| ${CRAFT.find((c) => c.key === r.craft)!.name.ja} | ${r.time} | ${r.dsnKm.toExponential(2)} km | ${r.horizonsKm.toExponential(4)} km | ${pct(dk)} | ${r.dsnRtlt.toLocaleString()} 秒 | ${Math.round(r.horizonsRtlt).toLocaleString()} 秒 | ${pct(dt)} |`);
  }
  const ok = dsn.filter((r) => Math.abs(r.horizonsKm / r.dsnKm - 1) <= TOL && Math.abs(r.horizonsRtlt / r.dsnRtlt - 1) <= TOL).length;
  const maxD = Math.max(...dsn.map((r) => Math.abs(r.horizonsKm / r.dsnKm - 1)));
  L.push(``, `- ±0.5%（DSN の有効数字3桁の丸めの幅）以内で一致：${ok} / ${dsn.length}`, `- 距離の差のいちばん大きいもの：${pct(maxD)}`, ``);
} else L.push(`- まだ対象の探査機が DSN に載っていない（pnpm dsn で集める）`, ``);

L.push(`## 2. AI の答え`, ``);
const normal = ai.filter((r) => !r.outOfData);
const ood = ai.filter((r) => r.outOfData);
const bad = normal.filter((r) => r.unmatched.length);
L.push(`| 確かめたこと | 結果 |`, `| --- | --- |`);
L.push(`| 答えの数字がすべてコードの計算と一致（${CRAFT.length}機 × 日本語${QUESTIONS.ja.length}問・英語${QUESTIONS.en.length}問） | ${normal.length - bad.length} / ${normal.length} |`);
L.push(`| データにないこと（「${OUT_OF_DATA.ja}」）に「データに入っていない」と答えた | ${ood.filter((r) => SAYS_NO_DATA.test(r.answer)).length} / ${ood.length} |`, ``);
for (const r of bad) L.push(`- 照合できなかった数字：${r.craft}（${r.lang}）「${r.question}」→ ${r.unmatched.join("、")}`);
if (bad.length) L.push(``);
L.push(`データにないことを聞いたときの答え：`, ``);
for (const r of ood) L.push(`- ${r.craft}：${r.answer.replace(/\n+/g, " ")}`);

L.push(``, `## 3. 探査機の解説（AI）`, ``);
const gBad = guide.filter((r) => r.unmatched.length);
L.push(`| 確かめたこと | 結果 |`, `| --- | --- |`, `| 解説の数字がすべてコードの計算・NASA・JAXA の説明と一致（${CRAFT.length}機 × 日本語・英語） | ${guide.length - gBad.length} / ${guide.length} |`, ``);
for (const r of gBad) L.push(`- 照合できなかった数字：${r.craft}（${r.lang}）→ ${r.unmatched.join("、")}`);

const MARK = "<!-- ここから下は手で書いた部分（pnpm eval で作り直しても残る） -->";
const prevMd = existsSync("eval/RESULTS.md") ? readFileSync("eval/RESULTS.md", "utf8") : "";
const hand = prevMd.includes(MARK) ? prevMd.slice(prevMd.indexOf(MARK)) : `${MARK}\n\n## 気づいたこと\n\n（結果を見て書く）\n`;
writeFileSync("eval/RESULTS.md", L.join("\n") + "\n\n" + hand);
console.log(L.join("\n"));
