// このころの世界を寄港地に割り振る（pnpm timeline）→ data/timeline.json
//
// 材料：Wikidata の出来事（data/world.json。その国の出来事とダーウィンの本文との結びつき）と、Wikipedia の年の記事の行（data/yearlines.json）
// 割り振り（コード）：航海の順に寄港地をたどり、まだ出していないものから 1 件ずつ
//   - この国では：Wikidata のその国の出来事、または世界の年の記事のうち寄港地の国・場所の名前が出てくる行（前後 2 か月）
//   - イギリスでは：「YEAR in the United Kingdom」の行（前後 2 か月、なければ同じ年の日付のない行）
//   - 科学では：「YEAR in science」の行（同じ年。前後 2 か月の日付があれば先に）
//   - 世界では：世界の年の記事の、そのほかの行（前後 1 か月）
// 説明（Claude）：割り振った年の記事の行だけ、日本語の見出しと 1 文に（英文の行はそのまま原文として出す）。数字は英文の行と照合
import { checkNumbers, generateObject } from "@advent/ai";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { z } from "zod";
import { wordNumbers } from "../lib/numwords.js";
import type { Line } from "./yearpages.mjs";

const dir = new URL("../", import.meta.url);
const read = (p: string) => JSON.parse(readFileSync(new URL(p, dir), "utf8"));
type Stop = { id: number; name: string; asWritten: string; country: string; from: { y: number; m: number }; to: { y: number; m: number }; points: { name: string; modern: string }[] };
const { stops }: { stops: Stop[] } = read("data/stops.json");
const lines0: (Line & { key: string })[] = (read("data/yearlines.json") as Line[]).map((l, i) => ({ ...l, key: `${l.page}#${i}` }));
type W = { qid: string; nameJa: string; text: string; quote: string; quoteOk: boolean; darwinPid: string; darwinQuote: string; darwinLinked: boolean; scope: string; date: string; yearOnly: boolean; article: string; links: number };
const world: Record<string, { items: W[] }> = read("data/world.json");

const ym = (y: number, m: number) => y * 12 + m;
/** 月の差（寄港地の期間に入れば 0）。日付のない行は大きな数 */
const gap = (l: { year: number; month: number }, s: Stop) => {
  if (!l.month) return l.year >= s.from.y && l.year <= s.to.y ? 50 : 999;
  const t = ym(l.year, l.month),
    a = ym(s.from.y, s.from.m),
    b = ym(s.to.y, s.to.m);
  return t < a ? a - t : t > b ? t - b : 0;
};
// 国の名前（英語）の言いかえ。世界の年の記事の行に、寄港地の国か場所の名前が出てくれば「この国では」
const ALIAS: Record<string, string[]> = {
  "United Kingdom": ["Britain", "British", "England", "English"],
  Brazil: ["Brazil", "Brazilian", "Rio de Janeiro", "Bahia", "Pernambuco"],
  Argentina: ["Argentina", "Argentine", "Buenos Aires", "Rosas", "Patagonia", "Río de la Plata", "Rio de la Plata"],
  Uruguay: ["Uruguay", "Montevideo"],
  Chile: ["Chile", "Chilean", "Valparaíso", "Valparaiso", "Concepción", "Santiago"],
  Peru: ["Peru", "Peruvian", "Lima", "Callao"],
  Ecuador: ["Ecuador", "Galápagos", "Galapagos"],
  Australia: ["Australia", "New South Wales", "Sydney", "Van Diemen", "Tasmania", "Swan River", "Hobart"],
  "New Zealand": ["New Zealand", "Māori", "Maori"],
  "South Africa": ["Cape Colony", "Cape Town", "Cape of Good Hope", "Boer", "Xhosa", "Zulu"],
  Mauritius: ["Mauritius"],
  "Falkland Islands": ["Falkland"],
  "French Polynesia": ["Tahiti"],
  "Cape Verde": ["Cape Verde"],
  Portugal: ["Azores", "Portugal", "Portuguese"],
};
const namesOf = (s: Stop) => {
  const c = Object.entries(ALIAS).find(([k]) => s.country.toLowerCase().includes(k.toLowerCase()) || k.toLowerCase().includes(s.country.toLowerCase()));
  // 寄港地の国がイギリスのとき（デヴォンポート・ファルマス）は、イギリスの行と重なるので国の名前は使わない
  return [...(c && c[0] !== "United Kingdom" ? c[1] : []), ...s.points.map((p) => p.modern.split(",")[0]).filter((n) => n.length >= 5)];
};
const mentions = (l: Line, names: string[]) => names.some((n) => new RegExp(`\\b${n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`, "i").test(l.text));

// Wikidata のその国の出来事は、先にいちばん合う寄港地を決める（ダーウィンの本文が触れている → 期間に近い → 航海の順で先）。
// 航海の順に割り振るだけだと、地震の前に寄った寄港地がコンセプシオン地震を取ってしまう
const bestStop = new Map<string, { id: number; rank: number[] }>();
for (const s of stops)
  for (const w of world[s.id]?.items ?? []) {
    if (w.scope !== "local" || !w.quoteOk) continue;
    const g = w.yearOnly ? 0 : gap({ year: Number(w.date.slice(0, 4)), month: Number(w.date.slice(5, 7)) }, s);
    const rank = [w.darwinLinked ? 0 : 1, g, s.id];
    const cur = bestStop.get(w.qid);
    const less = (a: number[], b: number[]) => a.findIndex((v, i) => v !== b[i]) >= 0 && a[a.findIndex((v, i) => v !== b[i])] < b[a.findIndex((v, i) => v !== b[i])];
    if (!cur || less(rank, cur.rank)) bestStop.set(w.qid, { id: s.id, rank });
  }

// 年の記事の行から外すもの：この航海そのもの（Beagle・Darwin が出てくる行）と、Wikidata の出来事と同じもの（その記事へのリンクがある行）
const wdArticles = new Set([...bestStop.keys()].flatMap((q) => Object.values(world).flatMap((x) => x.items.filter((w) => w.qid === q).map((w) => decodeURIComponent(w.article).replace(/_/g, " ").toLowerCase()))));
const lines = lines0.filter((l) => !/\b(Beagle|Darwin)\b/.test(l.text) && !l.links.some((a) => wdArticles.has(a.replace(/_/g, " ").toLowerCase())));
console.error(`年の記事の行：${lines0.length} → ${lines.length}（航海そのもの・Wikidata と同じ出来事を外した）`);

type Item = { scope: "local" | "home" | "science" | "world"; source: "wikidata" | "yearpage"; key: string; date: string; yearOnly: boolean; en: string; url: string; field?: string; wd?: W };
const used = new Set<string>();
const plan = new Map<number, Item[]>();
for (const s of stops) {
  const items: Item[] = [];
  const names = namesOf(s);
  const pick = <T,>(c: T[], key: (x: T) => string, score: (x: T) => number[]) => {
    const free = c.filter((x) => !used.has(key(x)));
    free.sort((a, b) => {
      const sa = score(a),
        sb = score(b);
      for (let i = 0; i < sa.length; i++) if (sa[i] !== sb[i]) return sa[i] - sb[i];
      return 0;
    });
    return free[0];
  };
  // この国では：Wikidata（ダーウィンの本文に結びつくものを先に）→ 世界の年の記事の、国・場所の名前が出てくる行
  const wd = (world[s.id]?.items ?? []).filter((w) => w.scope === "local" && w.quoteOk && bestStop.get(w.qid)?.id === s.id);
  const wdPick = pick(wd, (w) => w.qid, (w) => [w.darwinLinked ? 0 : 1, -w.links]);
  const localLines = lines.filter((l) => l.kind === "world" && mentions(l, names) && gap(l, s) <= 2);
  const linePick = pick(localLines, (l) => l.key, (l) => [gap(l, s)]);
  if (wdPick && (wdPick.darwinLinked || !linePick)) {
    used.add(wdPick.qid);
    items.push({ scope: "local", source: "wikidata", key: wdPick.qid, date: wdPick.date, yearOnly: wdPick.yearOnly, en: wdPick.quote, url: `https://en.wikipedia.org/wiki/${wdPick.article}`, wd: wdPick });
  } else if (linePick) {
    used.add(linePick.key);
    items.push({ scope: "local", source: "yearpage", key: linePick.key, date: `${linePick.year}-${String(linePick.month).padStart(2, "0")}-${String(linePick.day).padStart(2, "0")}`, yearOnly: !linePick.month, en: linePick.text, url: `https://en.wikipedia.org/wiki/${linePick.page.replace(/ /g, "_")}` });
  }
  const take = (scope: Item["scope"], c: (Line & { key: string })[], max: number) => {
    const l = pick(c.filter((x) => gap(x, s) <= max), (x) => x.key, (x) => [gap(x, s), x.month ? 0 : 1]);
    if (!l) return;
    used.add(l.key);
    items.push({ scope, source: "yearpage", key: l.key, date: `${l.year}-${String(l.month).padStart(2, "0")}-${String(l.day).padStart(2, "0")}`, yearOnly: !l.month, en: l.text, url: `https://en.wikipedia.org/wiki/${l.page.replace(/ /g, "_")}`, field: l.field });
  };
  take("home", lines.filter((l) => l.kind === "home"), 50);
  take("science", lines.filter((l) => l.kind === "science"), 50);
  take("world", lines.filter((l) => l.kind === "world" && !mentions(l, names)), 1);
  plan.set(s.id, items);
}

// ---------- 説明（年の記事の行だけ。Wikidata の出来事は説明済み） ----------
const Schema = z.object({
  items: z.array(
    z.object({
      i: z.number().int(),
      title: z.string().describe("日本語の短い見出し（15 字くらい。例：チリ憲法の公布、モールス信号の発明）"),
      text: z.string().describe("日本語の 1 文。英文に書いてあることだけ。です・ます調"),
    }),
  ),
});
const SYSTEM = `ダーウィンがビーグル号で航海していたころ（1831〜1836 年）の、世界・イギリス・科学の出来事の英文（Wikipedia の年の記事の 1 行）を、日本語の短い見出しと 1 文にする係です。
- 英文に書いてあることだけ。数字は英文にあるものだけ。人名・地名はカタカナで`;
const cachePath = new URL("data/timeline-ja.json", dir);
const ja: Record<string, { title: string; text: string; unmatched: string[] }> = existsSync(cachePath) ? JSON.parse(readFileSync(cachePath, "utf8")) : {};
const todo = [...plan.values()].flat().filter((x) => x.source === "yearpage" && !ja[x.key]);
for (let k = 0; k < todo.length; k += 20) {
  const batch = todo.slice(k, k + 20);
  const r = await generateObject({ label: "darwin-voyage-map/timeline", system: SYSTEM, prompt: JSON.stringify(batch.map((x, i) => ({ i, scope: x.scope, field: x.field ?? "", date: x.date, en: x.en }))), schema: Schema, maxTokens: 4000 });
  for (const it of r.items) {
    const x = batch[it.i];
    if (!x) continue;
    const allowed = [...[...x.en.matchAll(/\d[\d,]*(?:\.\d+)?/g)].map((m) => Number(m[0].replace(/,/g, ""))), ...wordNumbers(x.en), Number(x.date.slice(0, 4)), Number(x.date.slice(5, 7)), Number(x.date.slice(8, 10))];
    ja[x.key] = { title: it.title, text: it.text, unmatched: checkNumbers(`${it.title}\n${it.text}`, allowed, { ignore: (n) => Math.abs(n.value) <= 10 }).unmatched.map((u) => u.raw) };
  }
  writeFileSync(cachePath, JSON.stringify(ja, null, 1));
  console.error(`  説明 ${Math.min(k + 20, todo.length)} / ${todo.length}`);
}

type TItem = { scope: Item["scope"]; title: string; text: string; en: string; date: string; yearOnly: boolean; url: string; field?: string; darwin: { pid: string; quote: string } | null; unmatched: string[] };
const out: Record<number, TItem[]> = {};
for (const [id, items] of plan)
  out[id] = items.flatMap((x): TItem[] => {
    if (x.source === "wikidata") {
      const w = x.wd!;
      return [{ scope: x.scope, title: w.nameJa, text: w.text, en: w.quote, date: x.date, yearOnly: x.yearOnly, url: x.url, darwin: w.darwinLinked ? { pid: w.darwinPid, quote: w.darwinQuote } : null, unmatched: [] }];
    }
    const j = ja[x.key];
    return j ? [{ scope: x.scope, title: j.title, text: j.text, en: x.en, date: x.date, yearOnly: x.yearOnly, url: x.url, field: x.field ?? "", darwin: null, unmatched: j.unmatched }] : [];
  });
writeFileSync(new URL("data/timeline.json", dir), JSON.stringify(out, null, 1));
const all = Object.values(out).flat() as { scope: string; unmatched: string[] }[];
const count = (sc: string) => all.filter((x) => x.scope === sc).length;
console.error(`寄港地 ${stops.length} に ${all.length} 件（この国 ${count("local")}・イギリス ${count("home")}・科学 ${count("science")}・世界 ${count("world")}）。出来事のない寄港地 ${Object.values(out).filter((x) => !x.length).length}・材料にない数字 ${all.reduce((a, x) => a + x.unmatched.length, 0)}`);
