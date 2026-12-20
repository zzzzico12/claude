// 評価：実況の数字・名前がその時点のデータ（出来事の数字）と合っているか、大事な出来事を取りこぼしていないか、
// 実況の時刻が出来事からどれくらいずれているかを数える
//
// 使い方：pnpm eval   （public/data/<レース>-commentary.json を読む。AI は呼ばない）
import { readFileSync, existsSync } from "node:fs";
import { checkLine, positionClaims, type Commentary } from "../lib/commentary.js";
import { checkArticle, type Article } from "../lib/article.js";
import { rcCheck, type RcFile } from "../lib/rc.js";
import { detectEvents } from "../lib/events.js";
import { flagAt, indexRace, type Race } from "../lib/race.js";

const dir = new URL("../public/data/", import.meta.url);
const index: { id: string; title: string }[] = JSON.parse(readFileSync(new URL("index.json", dir), "utf8"));
const pct = (a: number, b: number) => (b ? `${a}/${b}（${Math.round((a / b) * 100)}%）` : "—");
const med = (a: number[]) => (a.length ? [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)] : NaN);

const rows: string[] = [];
const kinds = new Map<string, { n: number; ai: number }>();
const allDropped: { race: string; text: string; reason: string }[] = [];
let tot = { lines: 0, ai: 0, fb: 0, dropped: 0, ok: 0, p3: 0, p3ai: 0, p2: 0, p2ai: 0, p1: 0, p1ai: 0 };
const offsets: number[] = [];
const posClaims: { race: string; text: string; claim: string; ok: boolean }[] = [];
const silence: string[] = [];
const speakers: string[] = [];

for (const r of index) {
  const path = new URL(`${r.id}-commentary.json`, dir);
  if (!existsSync(path)) continue;
  const race: Race = JSON.parse(readFileSync(new URL(`${r.id}.json`, dir), "utf8"));
  const c: Commentary = JSON.parse(readFileSync(path, "utf8"));
  const ix = indexRace(race);
  const all = detectEvents(race, ix); // 大事さ 0（場つなぎの材料など）も照合には使う
  const events = all.filter((e) => e.priority >= 1);
  const byId = new Map(all.map((e) => [e.id, e]));

  // 1. 数字・名前の照合（出してある文を、もう一度出来事と照合する）
  let ok = 0;
  for (const l of c.lines) {
    const evs = l.eventIds.map((x) => byId.get(x)).filter((e) => e != null);
    if (evs.length && checkLine(race, ix, l.text, evs).ok) ok++;
    // 2. 時刻のずれ：読み始める時刻 − もとにした最初の出来事の時刻
    if (evs.length) offsets.push(l.t - Math.min(...evs.map((e) => e.t)));
    // 重なりを避けて読み始めを遅らせた文もあるので、もとにした出来事の時刻から見る（生成のときの照合と同じ）
    for (const pc of positionClaims(race, ix, l.text, Math.min(l.t, ...evs.map((e) => e.t)), Math.max(l.t, ...evs.map((e) => e.t)))) posClaims.push({ race: race.title, text: l.text, ...pc });
  }
  // 3. 取りこぼし：AI の文（補った文を除く）で触れた出来事
  const aiCovered = new Set(c.lines.filter((l) => !l.fallback).flatMap((l) => l.eventIds));
  const anyCovered = new Set(c.lines.flatMap((l) => l.eventIds));
  const cnt = (p: number) => events.filter((e) => e.priority === p);
  const cov = (p: number) => cnt(p).filter((e) => aiCovered.has(e.id)).length;
  for (const e of events.filter((e) => e.priority >= 2)) {
    const k = kinds.get(e.kind) ?? { n: 0, ai: 0 };
    k.n++;
    if (aiCovered.has(e.id)) k.ai++;
    kinds.set(e.kind, k);
  }
  const fb = c.lines.filter((l) => l.fallback).length;
  // 5. 掛け合い：解説の割合と、同じ話し手が続いたいちばん長い数
  const an = c.lines.filter((l) => l.speaker === "解説").length;
  let run = 0,
    maxRun = 0;
  c.lines.forEach((l, k) => {
    run = k && l.speaker === c.lines[k - 1].speaker ? run + 1 : 1;
    maxRun = Math.max(maxRun, run);
  });
  const specDrop = c.dropped.filter((d) => d.reason.includes("データにない話")).length;
  speakers.push(`| ${race.title} | ${c.lines.length - an} | ${an}（${Math.round((an / c.lines.length) * 100)}%） | ${maxRun} | ${specDrop} |`);
  // 4. 途切れ：等倍で読んだとき、前の文を読み終えてから次の文までの沈黙（1 字 0.18 秒で見積もる）
  let free = 0,
    talk = 0;
  const gaps: number[] = [];
  for (const l of c.lines) {
    const d = l.text.length * 0.18;
    // 赤旗で止まっている間は数えない（画面に「再開まで飛ばす」がある）
    if (l.t > free && flagAt(race, (l.t + free) / 2) !== "RED") gaps.push(l.t - free);
    talk += d;
    free = Math.max(l.t, free) + d;
  }
  gaps.sort((a, b) => a - b);
  const redSec = race.raceControl.filter((m) => m[3] === "RED").reduce((a, m) => a + Math.max(0, (all.find((e) => e.kind === "resume" && e.t > m[0])?.t ?? m[0]) - m[0]), 0);
  const span = c.lines[c.lines.length - 1].t - Math.max(0, c.lines[0].t) - redSec;
  silence.push(`| ${race.title} | ${c.lines.length} | ${c.lines.filter((l) => l.priority === 0).length} | ${Math.round((talk / span) * 100)}% | ${gaps[Math.floor(gaps.length / 2)].toFixed(0)} 秒 | ${gaps[Math.floor(gaps.length * 0.9)].toFixed(0)} 秒 | ${gaps[gaps.length - 1].toFixed(0)} 秒 | ${gaps.filter((g) => g > 30).length} |`);
  for (const d of c.dropped) allDropped.push({ race: race.title, text: d.text, reason: d.reason });
  rows.push(
    `| ${race.title} | ${events.length} | ${c.lines.length - fb} | ${fb} | ${c.dropped.length} | ${pct(ok, c.lines.length)} | ${pct(cov(3), cnt(3).length)} | ${pct(cov(2), cnt(2).length)} | ${pct(cov(1), cnt(1).length)} | ${cnt(3).every((e) => anyCovered.has(e.id)) ? "全部" : "漏れあり"} |`,
  );
  tot = {
    lines: tot.lines + c.lines.length,
    ai: tot.ai + c.lines.length - fb,
    fb: tot.fb + fb,
    dropped: tot.dropped + c.dropped.length,
    ok: tot.ok + ok,
    p3: tot.p3 + cnt(3).length,
    p3ai: tot.p3ai + cov(3),
    p2: tot.p2 + cnt(2).length,
    p2ai: tot.p2ai + cov(2),
    p1: tot.p1 + cnt(1).length,
    p1ai: tot.p1ai + cov(1),
  };
}

console.log("## 実況の照合と取りこぼし\n");
console.log("| レース | 出来事（大事さ 1 以上） | AI の文 | 補った文 | 照合で外した文 | 数字・名前が出来事と一致 | 大事さ 3 を AI が伝えた | 大事さ 2 | 大事さ 1 | 大事さ 3 は画面に出るか |");
console.log("| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |");
for (const r of rows) console.log(r);
console.log(
  `| 合計 | | ${tot.ai} | ${tot.fb} | ${tot.dropped} | ${pct(tot.ok, tot.lines)} | ${pct(tot.p3ai, tot.p3)} | ${pct(tot.p2ai, tot.p2)} | ${pct(tot.p1ai, tot.p1)} | |\n`,
);
console.log(`外した文の割合：${pct(tot.dropped, tot.ai + tot.dropped)}（AI が書いた文のうち）\n`);
console.log("### 出来事の種類ごと（大事さ 2 以上を AI が伝えた割合）\n");
console.log("| 種類 | 数 | AI が伝えた |\n| --- | --- | --- |");
for (const [k, v] of [...kinds].sort((a, b) => b[1].n - a[1].n)) console.log(`| ${k} | ${v.n} | ${pct(v.ai, v.n)} |`);
console.log("\n### 実況と解説の掛け合い\n");
console.log("| レース | 実況の文 | 解説の文 | 同じ話し手が続いた最長 | データにない話（タイヤ・戦略など）で外した文 |\n| --- | --- | --- | --- | --- |");
for (const r of speakers) console.log(r);
console.log("\n### 途切れずに実況できているか（等倍で読んだときの見積もり。赤旗で止まっている間は除く）\n");
console.log("| レース | 実況の文 | うち場つなぎ | 話している時間の割合 | 沈黙の中央値 | 沈黙の 90% 点 | いちばん長い沈黙 | 30 秒を超えた沈黙 |\n| --- | --- | --- | --- | --- | --- | --- | --- |");
for (const r of silence) console.log(r);
console.log(`\n時刻のずれ（読み始め − 出来事）：中央値 ${med(offsets).toFixed(1)} 秒・最大 ${Math.max(...offsets).toFixed(1)} 秒（${offsets.length} 文）\n`);
const pcOk = posClaims.filter((p) => p.ok).length;
console.log(`### データとの直接の照合（「名前…N位」）\n\n一致 ${pct(pcOk, posClaims.length)}\n`);
for (const p of posClaims.filter((p) => !p.ok)) console.log(`- 合わない：${p.race}「${p.text}」（${p.claim}）`);
console.log("");
console.log("### 照合で外した文\n");
for (const d of allDropped) console.log(`- ${d.race}：「${d.text}」— ${d.reason}`);

// ---- 聞く人ごとの実況（はじめて・こども） ----
console.log("\n### 聞く人ごとの実況\n");
console.log("| レース | 聞く人 | 文 | 解説 | 照合で外した文 | 数字・名前が出来事と一致 | 「名前…N位」がデータと一致 | 大事さ 3 を伝えた | 大事さ 2 | 1 文の長さ（中央値） | 沈黙の中央値 | 用語集の言葉を使った文 |");
console.log("| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |");
const GLOSS = ["ポールポジション", "グリッド", "ピットイン", "ピットレーン", "セーフティカー", "バーチャルセーフティカー", "赤旗", "黄旗", "青旗", "黒旗", "チェッカー", "ファステストラップ", "タイムペナルティ", "トラックリミット", "周回遅れ", "スチュワード", "オープニングラップ"];
for (const r of index) {
  const race: Race = JSON.parse(readFileSync(new URL(`${r.id}.json`, dir), "utf8"));
  const ix = indexRace(race);
  const all = detectEvents(race, ix);
  const byId = new Map(all.map((e) => [e.id, e]));
  for (const st of ["", "-beginner", "-kids"]) {
    const path = new URL(`${r.id}-commentary${st}.json`, dir);
    if (!existsSync(path)) continue;
    const c: Commentary = JSON.parse(readFileSync(path, "utf8"));
    let ok = 0,
      pcAll = 0,
      pcOk = 0,
      gloss = 0;
    for (const l of c.lines) {
      const evs = l.eventIds.map((x) => byId.get(x)).filter((e) => e != null);
      if (evs.length && checkLine(race, ix, l.text, evs, { plainTerms: !!st }).ok) ok++;
      const pcs = positionClaims(race, ix, l.text, Math.min(l.t, ...evs.map((e) => e.t)), Math.max(l.t, ...evs.map((e) => e.t)));
      pcAll += pcs.length;
      pcOk += pcs.filter((p) => p.ok).length;
      if (st && GLOSS.some((g) => l.text.includes(g)) && /とは|のこと|ということ|という意味|つまり|合図/.test(l.text)) gloss++;
    }
    const covered = new Set(c.lines.filter((l) => !l.fallback).flatMap((l) => l.eventIds));
    const p = (n: number) => all.filter((e) => e.priority === n);
    const len = c.lines.map((l) => l.text.length).sort((a, b) => a - b);
    let free = 0;
    const gaps: number[] = [];
    for (const l of c.lines) {
      const d = l.text.length * 0.18;
      if (l.t > free && flagAt(race, (l.t + free) / 2) !== "RED") gaps.push(l.t - free);
      free = Math.max(l.t, free) + d;
    }
    gaps.sort((a, b) => a - b);
    const an = c.lines.filter((l) => l.speaker === "解説").length;
    console.log(
      `| ${race.title} | ${st ? (st === "-kids" ? "こども" : "はじめて") : "標準"} | ${c.lines.length} | ${Math.round((an / c.lines.length) * 100)}% | ${c.dropped.length} | ${pct(ok, c.lines.length)} | ${pct(pcOk, pcAll)} | ${pct(p(3).filter((e) => covered.has(e.id)).length, p(3).length)} | ${pct(p(2).filter((e) => covered.has(e.id)).length, p(2).length)} | ${len[len.length >> 1]} 字 | ${gaps[gaps.length >> 1]?.toFixed(0)} 秒 | ${st ? gloss : "—"} |`,
    );
  }
}

// ---- 審判の連絡の訳 ----
console.log("\n### 審判（レースコントロール）の連絡の訳\n");
console.log("| レース | 連絡 | うち細かいもの（黄旗・青旗など） | 訳を出した | 訳がもとの文と合う（もう一度照合） | 用語の説明を付けた | 照合で直させた |\n| --- | --- | --- | --- | --- | --- | --- |");
const rcDropped: string[] = [];
for (const r of index) {
  const path = new URL(`${r.id}-rc.json`, dir);
  if (!existsSync(path)) continue;
  const race: Race = JSON.parse(readFileSync(new URL(`${r.id}.json`, dir), "utf8"));
  const f: RcFile = JSON.parse(readFileSync(path, "utf8"));
  const tr = f.items.filter((x) => x.ja != null);
  const ok = tr.filter((x) => rcCheck(race, x.text, x.ja!, x.terms).ok).length;
  console.log(`| ${race.title} | ${f.items.length} | ${f.items.filter((x) => x.minor).length} | ${pct(tr.length, f.items.length)} | ${pct(ok, tr.length)} | ${f.items.filter((x) => x.terms?.length).length} | ${f.dropped.length} |`);
  for (const d of f.dropped) rcDropped.push(`- ${race.title}：${d.text}「${d.ja}」— ${d.reason}（${d.attempt} 回目）`);
}
if (rcDropped.length) console.log("\n照合で直させた訳：\n\n" + rcDropped.join("\n"));

// ---- 朝刊の記事 ----
console.log("\n### 朝刊の記事\n");
console.log("| レース | 見出し | 何回目で照合を通ったか | 本文の字数 | もう一度照合 | 事実の行 |\n| --- | --- | --- | --- | --- | --- |");
const artIssues: string[] = [];
for (const r of index) {
  const path = new URL(`${r.id}-article.json`, dir);
  if (!existsSync(path)) continue;
  const race: Race = JSON.parse(readFileSync(new URL(`${r.id}.json`, dir), "utf8"));
  const ix = indexRace(race);
  const a: Article = JSON.parse(readFileSync(path, "utf8"));
  const text = [a.headline, a.subhead, a.lead, ...a.body, a.column.title, a.column.text].join("\n");
  const re = checkArticle(race, ix, a.facts, text);
  console.log(`| ${race.title} | ${a.headline}／${a.subhead} | ${a.passedAt ?? "通らず"} | ${[a.lead, ...a.body].join("").length} 字 | ${re.length ? re.join("・") : "合う"} | ${a.facts.length} |`);
  for (const i of a.issues) artIssues.push(`- ${race.title}（${i.attempt} 回目）：${i.reasons.join("・")}`);
}
if (artIssues.length) console.log("\n照合で書き直させたところ：\n\n" + artIssues.join("\n"));
