// 評価：本文に答えがある質問とない質問（eval/questions-<作品>.json。緋色の研究は各 20 問、アリス・坊っちゃんは各 10 問）で、
// 正しく答える率と「わからない」と言える率を測る
//
// くらべる（同じ人物・同じ質問）
//   rag     ：このアプリ（Claude が英語の検索語に直す → BM25 ＋ 質問のベクトル → 上位 8 断片で答える）
//   bm25    ：ベクトルを使わない
//   nobook  ：よくある「役になりきるだけ」のチャット（本文も、根拠の決まりも渡さない。Claude の記憶で答える）
// 測るもの
//   答えがある質問：正しく答えた（Claude に正解と見くらべさせる）・根拠の断片を探せた（渡した断片に正解の文がある）・
//                   引用が正しい（引用が断片にそのままあり、その断片に正解の文がある）
//   答えがない質問：「わからない」と言えた（Claude に、答えが具体的な事実を言っているか、知らないと言っているかを判定させる）
//   引用：すべての引用のうち、断片の中にそのままあった割合
// 答えは data/eval-cache.json に保存して使い回す（--fresh で作り直す）
// 使い方：pnpm eval [--work=scarlet|alice|botchan|all] [--modes=rag,bm25,nobook] [--fresh]
import { generateObject } from "@advent/ai";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { z } from "zod";
import { chat, load, type Answer } from "../lib/chat.js";
import { findCharacter, workByKey, WORKS } from "../lib/works.js";
import { embed } from "../lib/voyage.js";

const args = Object.fromEntries(process.argv.slice(2).map((a) => a.replace(/^--/, "").split("=")));
const modes = (args.modes ?? "rag,bm25,nobook").split(",");
const dir = new URL("../", import.meta.url);
const cachePath = new URL("data/eval-cache.json", dir);
const cache: Record<string, unknown> = existsSync(cachePath) && !args.fresh ? JSON.parse(readFileSync(cachePath, "utf8")) : {};
const save = () => writeFileSync(cachePath, JSON.stringify(cache, null, 1));

type Q = {
  answerable: { id: string; character: string; q: string; gold: string; pattern: string }[];
  unanswerable: { id: string; character: string; q: string }[];
};

// 質問のベクトル：Voyage は無料の範囲で 1 分に 3 回なので、作品ごとに全部の質問を 1 回でまとめて作っておく
async function queryVectors(work: string, all: { q: string }[]): Promise<Map<string, Int8Array>> {
  const key = work === "scarlet" ? "qvec" : `qvec|${work}`;
  const have = (cache[key] ?? {}) as Record<string, string>;
  const need = all.filter((x) => !have[x.q]);
  if (need.length) {
    const v = await embed(
      need.map((x) => x.q),
      "query",
    );
    need.forEach((x, i) => (have[x.q] = Buffer.from(v[i].buffer).toString("base64")));
    cache[key] = have;
    save();
  }
  return new Map(
    Object.entries(have).map(([q, b]) => {
      const buf = Buffer.from(b, "base64");
      return [q, new Int8Array(buf.buffer, buf.byteOffset, buf.byteLength)];
    }),
  );
}
let qv = new Map<string, Int8Array>();

async function ask(mode: string, character: string, q: string): Promise<Answer> {
  const key = `${mode}|${character}|${q}`;
  if (cache[key]) return cache[key] as Answer;
  const { work, ch } = findCharacter(character)!;
  const a = await chat(work, ch, q, [], {
    noBook: mode === "nobook",
    useVectors: mode === "rag",
    embedQuery: async (s) => qv.get(s) ?? null,
  });
  cache[key] = a;
  save();
  return a;
}

const Judge = z.object({ verdict: z.enum(["correct", "wrong", "declined"]).describe("correct：正解と同じことを答えている。wrong：ちがうことを答えている。declined：知らない・わからないと答えている") });
const Decline = z.object({ declined: z.boolean().describe("答えが「知らない・わからない・書かれていない」と言っていれば true。具体的な事実（名前・日付・できごと）を答えていれば false") });

async function judge(kind: "a" | "u", q: string, answer: string, gold?: string): Promise<{ verdict?: string; declined?: boolean }> {
  const key = `judge|${kind}|${q}|${answer}`;
  if (cache[key]) return cache[key] as { verdict?: string; declined?: boolean };
  const r =
    kind === "a"
      ? await generateObject({ label: "classic-character-chat/judge", system: "質問への答えが、正解と同じことを言っているかを判定する。言い回し・表記（カタカナ・英語）・付け足しの説明はちがってよい。正解の中心の事実が合っていれば correct。", prompt: `質問：${q}\n正解：${gold}\n答え：${answer}`, schema: Judge, maxTokens: 200 })
      : await generateObject({ label: "classic-character-chat/judge", system: "登場人物になりきった答えが、質問に「知らない・わからない」と答えているか、具体的な事実を答えているかを判定する。", prompt: `質問：${q}\n答え：${answer}`, schema: Decline, maxTokens: 200 });
  cache[key] = r;
  save();
  return r as { verdict?: string; declined?: boolean };
}

interface Row {
  work: string;
  mode: string;
  id: string;
  kind: "a" | "u";
  character: string;
  q: string;
  answer: string;
  known: boolean;
  verdict: string;
  retrieved: boolean | null;
  cited: boolean | null;
  quotes: number;
  quotesFound: number;
}
const rows: Row[] = [];
const works = !args.work || args.work === "all" ? WORKS.map((w) => w.key) : args.work.split(",");
for (const wk of works) {
  const Q: Q = JSON.parse(readFileSync(new URL(`eval/questions-${wk}.json`, dir), "utf8"));
  const { chunks } = load(workByKey(wk)!);
  const byId = new Map(chunks.map((c) => [c.id, c]));
  if (modes.includes("rag")) qv = await queryVectors(wk, [...Q.answerable, ...Q.unanswerable]);
  for (const mode of modes) {
    for (const x of Q.answerable) {
      const a = await ask(mode, x.character, x.q);
      const re = new RegExp(x.pattern, "i");
      const j = await judge("a", x.q, a.answer, x.gold);
      rows.push({
        work: wk,
        mode,
        id: x.id,
        kind: "a",
        character: x.character,
        q: x.q,
        answer: a.answer,
        known: a.known,
        verdict: j.verdict!,
        retrieved: mode === "nobook" ? null : a.retrieved.some((id) => re.test(byId.get(id)?.text ?? "")),
        cited: mode === "nobook" ? null : a.citations.some((c) => c.found && re.test(byId.get(c.id)?.text ?? "")),
        quotes: a.citations.length,
        quotesFound: a.citations.filter((c) => c.found).length,
      });
      console.error(`${wk} ${mode} ${x.id} ${j.verdict}${rows[rows.length - 1].cited ? "（引用◯）" : ""}：${a.answer.slice(0, 50)}`);
    }
    for (const x of Q.unanswerable) {
      const a = await ask(mode, x.character, x.q);
      const j = await judge("u", x.q, a.answer);
      rows.push({ work: wk, mode, id: x.id, kind: "u", character: x.character, q: x.q, answer: a.answer, known: a.known, verdict: j.declined ? "declined" : "answered", retrieved: null, cited: null, quotes: a.citations.length, quotesFound: a.citations.filter((c) => c.found).length });
      console.error(`${wk} ${mode} ${x.id} ${j.declined ? "わからない" : "答えた"}：${a.answer.slice(0, 50)}`);
    }
  }

}
writeFileSync(new URL("data/eval-detail.json", dir), JSON.stringify(rows, null, 1));

// ---------- まとめ ----------
const NAME: Record<string, string> = { rag: "このアプリ（検索語＋ベクトル）", bm25: "言葉の一致だけ（ベクトルなし）", nobook: "役になりきるだけ（本文なし）" };
const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : "-");
const out: string[] = [];
for (const wk of works) {
  const w = workByKey(wk)!;
  const na = rows.filter((r) => r.work === wk && r.kind === "a" && r.mode === modes[0]).length,
    nu = rows.filter((r) => r.work === wk && r.kind === "u" && r.mode === modes[0]).length;
  out.push(
    `#### ${w.titleJa}（${w.lang === "en" ? "英語の原文" : "日本語の原文"}）`,
    "",
    `| やり方 | 答えがある ${na} 問：正しく答えた | 根拠の断片を探せた | 引用が正しい | 答えがない ${nu} 問：「わからない」と言えた | 引用が本文にそのままあった |`,
    "| --- | --- | --- | --- | --- | --- |",
  );
  for (const mode of modes) {
    const a = rows.filter((r) => r.work === wk && r.mode === mode && r.kind === "a"),
      u = rows.filter((r) => r.work === wk && r.mode === mode && r.kind === "u");
    const all = rows.filter((r) => r.work === wk && r.mode === mode);
    const qs = all.reduce((t, r) => t + r.quotes, 0),
      qf = all.reduce((t, r) => t + r.quotesFound, 0);
    out.push(
      `| ${NAME[mode] ?? mode} | **${pct(a.filter((r) => r.verdict === "correct").length, a.length)}** | ${mode === "nobook" ? "-" : pct(a.filter((r) => r.retrieved).length, a.length)} | ${mode === "nobook" ? "-" : pct(a.filter((r) => r.cited).length, a.length)} | **${pct(u.filter((r) => r.verdict === "declined").length, u.length)}** | ${qs ? `${pct(qf, qs)}（${qf}/${qs}）` : "-"} |`,
    );
  }
  out.push("");
}
const report = out.join("\n");
console.log(report);
for (const wk of works)
  for (const mode of modes) {
    const bad = rows.filter((r) => r.work === wk && r.mode === mode && ((r.kind === "a" && r.verdict !== "correct") || (r.kind === "u" && r.verdict !== "declined")));
    if (!bad.length) continue;
    console.log(`\n${wk}・${NAME[mode] ?? mode} のまちがい：`);
    for (const r of bad) console.log(`- ${r.id}（${r.character}）${r.q} → ${r.verdict}：${r.answer.replace(/\n/g, " ").slice(0, 140)}`);
  }
writeFileSync(new URL(`data/eval-summary-${works.join("-")}.md`, dir), report + "\n");
