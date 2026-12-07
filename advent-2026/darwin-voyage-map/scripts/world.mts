// このころの世界（pnpm world）→ data/world.json
//
// 1. 出来事を集める（QLever の Wikidata）：1831-06〜1836-12 の年月（P585 か P580）があり、国（P17、または場所 P276 の国）がわかり、
//    英語版 Wikipedia の記事がある「出来事（Q1190554 の仲間）」と「法律（Q7748 の仲間）」。言語版の数（sitelinks）を大きさの目安に
// 2. 寄港地に結びつける（コード）：
//    - その国では：寄港地の国（寄港地の場所の Wikidata の P17）で、寄港地の期間の前後 6 か月
//    - イギリスでは：ビーグル号の母国で、同じ年。候補は 6 件（画面では、くり返さないよう航海の順に 1 件ずつ割り振る）
//    - 世界では：上のどちらでもなく、同じ年で言語版が 15 以上。候補は 6 件
// 3. 説明（Claude）：出来事ごとに 1 回、英語版 Wikipedia の冒頭をもとに日本語の名前と 1〜2 文（記事の英文を引用）。
//    その国の出来事は、寄港地ごとに、ダーウィンの本文（その寄港地の段落）に触れた文があれば引用させる。引用・数字はコードで照合
import { checkNumbers, generateObject } from "@advent/ai";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { z } from "zod";
import { wordNumbers } from "../lib/numwords.js";
import { quoteFound } from "../lib/quote.js";
import { parseBook } from "../lib/text.js";

const UA = "advent-2026/darwin-voyage-map (https://github.com/zzzzico12/claude)";
const dir = new URL("../", import.meta.url);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const UK = new Set(["Q145", "Q174193"]);

// ---------- 1. 出来事 ----------
type Ev = { qid: string; label: string; date: string; yearOnly: boolean; countries: string[]; links: number; article: string };
const evPath = new URL("data/events.json", dir);
let events: Ev[];
if (existsSync(evPath)) events = JSON.parse(readFileSync(evPath, "utf8"));
else {
  const q = (cls: string) => `PREFIX wd: <http://www.wikidata.org/entity/>
PREFIX wdt: <http://www.wikidata.org/prop/direct/>
PREFIX wikibase: <http://wikiba.se/ontology#>
PREFIX schema: <http://schema.org/>
PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>
PREFIX xsd: <http://www.w3.org/2001/XMLSchema#>
SELECT DISTINCT ?e ?label ?date ?country ?links ?art WHERE {
  { ?e wdt:P585 ?date } UNION { ?e wdt:P580 ?date } UNION { ?e wdt:P577 ?date }
  FILTER(?date >= "1831-06-01T00:00:00Z"^^xsd:dateTime && ?date < "1837-01-01T00:00:00Z"^^xsd:dateTime)
  { ?e wdt:P17 ?country } UNION { ?e wdt:P276/wdt:P17 ?country } UNION { ?e wdt:P1001 ?country }
  ?e wdt:P31/wdt:P279* wd:${cls} .
  ?e wikibase:sitelinks ?links . FILTER(?links >= 3)
  ?art schema:about ?e ; schema:isPartOf <https://en.wikipedia.org/> .
  ?e rdfs:label ?label . FILTER(lang(?label) = "en")
}`;
  const map = new Map<string, Ev>();
  for (const cls of ["Q1190554", "Q7748"]) {
    const r = await fetch("https://qlever.dev/api/wikidata", {
      method: "POST",
      headers: { "User-Agent": UA, Accept: "application/sparql-results+json", "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ query: q(cls), send: "20000" }),
    });
    const d = await r.json();
    for (const x of d.results.bindings) {
      const qid = x.e.value.split("/").pop();
      const date = x.date.value.slice(0, 10);
      const e: Ev = map.get(qid) ?? { qid, label: x.label.value, date, yearOnly: date.endsWith("-01-01"), countries: [] as string[], links: Number(x.links.value), article: decodeURIComponent(x.art.value.split("/wiki/")[1]) };
      // いちばん早い日付
      if (date < e.date) Object.assign(e, { date, yearOnly: date.endsWith("-01-01") });
      const c = x.country.value.split("/").pop();
      if (!e.countries.includes(c)) e.countries.push(c);
      map.set(qid, e);
    }
    await sleep(1000);
  }
  // ビーグル号の航海そのものは除く
  events = [...map.values()].filter((e) => e.qid !== "Q2307707" && !/voyage of HMS Beagle/i.test(e.label));
  writeFileSync(evPath, JSON.stringify(events, null, 1));
}
console.error(`出来事：${events.length}`);

// 出来事の種類（P31）と場所の座標（P625、なければ場所 P276 の P625）。歌・展覧会などを外し、「その国」は場所が寄港地から 1,500 km 以内に
const infoPath = new URL("data/event-info.json", dir);
const info: Record<string, { types: string[]; lat: number | null; lon: number | null }> = existsSync(infoPath) ? JSON.parse(readFileSync(infoPath, "utf8")) : {};
type Claims = Record<string, { mainsnak?: { datavalue?: { value?: { id?: string; latitude?: number; longitude?: number } } } }[]>;
const getEntities = async (ids: string[]) => {
  const out: Record<string, { claims?: Claims }> = {};
  for (let k = 0; k < ids.length; k += 50) {
    const r = await fetch(`https://www.wikidata.org/w/api.php?action=wbgetentities&format=json&props=claims&ids=${ids.slice(k, k + 50).join("|")}`, { headers: { "User-Agent": UA } });
    Object.assign(out, (await r.json()).entities);
    await sleep(300);
  }
  return out;
};
const needInfo = events.map((e) => e.qid).filter((q) => !(q in info));
if (needInfo.length) {
  const ents = await getEntities(needInfo);
  const locs = new Map<string, string>();
  for (const [q, e] of Object.entries(ents)) {
    const c = e.claims?.P625?.[0]?.mainsnak?.datavalue?.value;
    info[q] = { types: (e.claims?.P31 ?? []).map((x) => x.mainsnak?.datavalue?.value?.id ?? "").filter(Boolean), lat: c?.latitude ?? null, lon: c?.longitude ?? null };
    const l = e.claims?.P276?.[0]?.mainsnak?.datavalue?.value?.id;
    if (!c && l) locs.set(q, l);
  }
  const le = await getEntities([...new Set(locs.values())]);
  for (const [q, l] of locs) {
    const c = le[l]?.claims?.P625?.[0]?.mainsnak?.datavalue?.value;
    if (c?.latitude != null) Object.assign(info[q], { lat: c.latitude, lon: c.longitude });
  }
  writeFileSync(infoPath, JSON.stringify(info, null, 1));
}
// 歌・国歌・展覧会・美術展・芸術作品などは「出来事」に入れない
const NOT_EVENT = new Set(["Q23691", "Q262478", "Q484692", "Q7366", "Q2223653", "Q464980", "Q667276", "Q838948", "Q17537576", "Q1656682"]);
events = events.filter((e) => !(info[e.qid]?.types ?? []).some((t) => NOT_EVENT.has(t)));
console.error(`歌・展覧会などを外して：${events.length}`);

// ---------- 2. 寄港地に結びつける ----------
type Stop = { id: number; name: string; asWritten: string; lat: number; lon: number; from: { y: number; m: number }; to: { y: number; m: number }; pids: string[]; points: { pid: string; name: string; modern: string }[] };
const km = (a: { lat: number; lon: number }, b: { lat: number; lon: number }) => {
  const r = Math.PI / 180;
  const h = Math.sin(((b.lat - a.lat) * r) / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(((b.lon - a.lon) * r) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
};
/** 出来事の場所が分かっていて、寄港地から 1,500 km より遠ければ「その国」には入れない（タヒチとパリなど） */
const nearEnough = (e: Ev, s: Stop) => {
  const i = info[e.qid];
  return i?.lat == null || i.lon == null || km(s, { lat: i.lat, lon: i.lon }) <= 1500;
};
const { stops }: { stops: Stop[] } = JSON.parse(readFileSync(new URL("data/stops.json", dir), "utf8"));
const geo: Record<string, { modern: { qid?: string } | null }> = JSON.parse(readFileSync(new URL("data/geo.json", dir), "utf8"));
// 寄港地の国：寄港地の場所の Wikidata の P17
const placeQ = new Map<number, string>();
for (const s of stops) {
  const p = s.points.find((x) => x.modern === s.name) ?? s.points[0];
  const q = geo[`${p.pid}|${p.name}`]?.modern?.qid;
  if (q) placeQ.set(s.id, q);
}
const countryOf = new Map<string, string[]>();
const qs = [...new Set(placeQ.values())];
for (let k = 0; k < qs.length; k += 50) {
  const r = await fetch(`https://www.wikidata.org/w/api.php?action=wbgetentities&format=json&props=claims&ids=${qs.slice(k, k + 50).join("|")}`, { headers: { "User-Agent": UA } });
  const d = await r.json();
  for (const [id, e] of Object.entries<{ claims?: { P17?: { mainsnak?: { datavalue?: { value?: { id?: string } } } }[] } }>(d.entities))
    countryOf.set(id, (e.claims?.P17 ?? []).map((c) => c.mainsnak?.datavalue?.value?.id ?? "").filter(Boolean));
  await sleep(300);
}
const ym = (y: number, m: number) => y * 12 + m;
const evYm = (e: Ev) => ym(Number(e.date.slice(0, 4)), Number(e.date.slice(5, 7)));
/** 出来事が寄港地の期間（前後 pad か月）に入るか。年だけの出来事は、期間に同じ年が入っていれば */
const within = (e: Ev, s: Stop, pad: number) => {
  const y = Number(e.date.slice(0, 4));
  if (e.yearOnly) return y >= s.from.y && y <= s.to.y;
  const t = evYm(e);
  return t >= ym(s.from.y, s.from.m) - pad && t <= ym(s.to.y, s.to.m) + pad;
};
type Pick = { ev: Ev; scope: "local" | "home" | "world" };
const picks = new Map<number, Pick[]>();
for (const s of stops) {
  const cs = countryOf.get(placeQ.get(s.id) ?? "") ?? [];
  const local = events.filter((e) => e.countries.some((c) => cs.includes(c)) && !e.countries.some((c) => UK.has(c) && !cs.includes(c)) && within(e, s, 6) && nearEnough(e, s));
  const sameYear = (e: Ev) => Number(e.date.slice(0, 4)) >= s.from.y && Number(e.date.slice(0, 4)) <= s.to.y;
  const home = events.filter((e) => e.countries.some((c) => UK.has(c)) && !local.includes(e) && sameYear(e));
  const world = events.filter((e) => !local.includes(e) && !home.includes(e) && e.links >= 15 && sameYear(e));
  const top = (a: Ev[], n: number) => [...a].sort((x, y) => y.links - x.links).slice(0, n);
  picks.set(s.id, [...top(local, 3).map((ev) => ({ ev, scope: "local" as const })), ...top(home, 6).map((ev) => ({ ev, scope: "home" as const })), ...top(world, 6).map((ev) => ({ ev, scope: "world" as const }))]);
}
console.error(`寄港地のうち、その国の出来事があるもの：${[...picks.values()].filter((p) => p.some((x) => x.scope === "local")).length} / ${stops.length}`);

// ---------- 3. 記事の冒頭 ----------
const extPath = new URL("data/event-extracts.json", dir);
const ext: Record<string, string> = existsSync(extPath) ? JSON.parse(readFileSync(extPath, "utf8")) : {};
const need = [...new Set([...picks.values()].flat().map((p) => p.ev.article))].filter((a) => !(a in ext));
for (let k = 0; k < need.length; k += 20) {
  const titles = need.slice(k, k + 20).map((t) => t.replace(/_/g, " "));
  const r = await fetch(`https://en.wikipedia.org/w/api.php?${new URLSearchParams({ action: "query", format: "json", formatversion: "2", prop: "extracts", exintro: "1", explaintext: "1", exchars: "1500", exlimit: "max", redirects: "1", titles: titles.join("|") })}`, { headers: { "User-Agent": UA } });
  const d = await r.json();
  const back = new Map<string, string>();
  for (const n of d.query?.normalized ?? []) back.set(n.to, n.from);
  for (const n of d.query?.redirects ?? []) back.set(n.to, back.get(n.from) ?? n.from);
  for (const p of d.query?.pages ?? []) ext[(back.get(p.title) ?? p.title).replace(/ /g, "_")] = p.extract ?? "";
  writeFileSync(extPath, JSON.stringify(ext));
  await sleep(500);
}

// ---------- 4. 説明 ----------
const book = parseBook(readFileSync(new URL("data/src/pg944.txt", dir), "utf8"));
const para = new Map(book.flatMap((c) => c.paragraphs.map((p) => [p.id, p.text] as const)));
const COMMON = new Set(["England", "English", "Spanish", "Spain", "South", "North", "America", "American", "Indians", "Indian", "British", "Europe", "European", "There", "These", "Their", "Which", "After", "During", "Captain", "United", "States", "President", "Government", "Republic", "Island", "Islands", "January", "February", "March", "April", "August", "September", "October", "November", "December"]);
const nouns = (t: string) => new Set([...t.matchAll(/\b[A-Z][a-zé]{4,}\b/g)].map((m) => m[0]).filter((w) => !COMMON.has(w)));

// 4a. 出来事ごとの説明（12 件ずつ）
const Desc = z.object({
  items: z.array(
    z.object({
      qid: z.string(),
      nameJa: z.string().describe("出来事の日本語の名前（短く。例：ラガマフィン戦争、奴隷制廃止法）"),
      text: z.string().describe("日本語の 1〜2 文。何が起きたか。です・ます調。記事に書いてあることだけ"),
      quote: z.string().describe("記事の英文をそのまま写した 1 文か句"),
    }),
  ),
});
const DESC_SYSTEM = `ダーウィンがビーグル号で航海していたころ（1831〜1836 年）の出来事を、日本語で短く紹介する係です。
- 材料は渡した Wikipedia の記事の冒頭だけ。書いていないことは足さない。数字は記事にあるものだけ
- 記事の英文をそのまま写した引用を付ける（訳した英文は引用にしない）`;
const descPath = new URL("data/event-desc.json", dir);
type DescItem = z.infer<typeof Desc>["items"][number] & { quoteOk: boolean; unmatched: string[] };
const desc: Record<string, DescItem> = existsSync(descPath) ? JSON.parse(readFileSync(descPath, "utf8")) : {};
const evByQ = new Map(events.map((e) => [e.qid, e]));
const todo = [...new Set([...picks.values()].flat().map((p) => p.ev.qid))].filter((q) => !desc[q]);
for (let k = 0; k < todo.length; k += 12) {
  const batch = todo.slice(k, k + 12).map((q) => evByQ.get(q)!);
  const r = await generateObject({
    label: "darwin-voyage-map/world",
    system: DESC_SYSTEM,
    prompt: JSON.stringify(batch.map((e) => ({ qid: e.qid, name: e.label, date: e.date, article: (ext[e.article] ?? "").slice(0, 1200) }))),
    schema: Desc,
    maxTokens: 4000,
  });
  for (const it of r.items) {
    const e = evByQ.get(it.qid);
    if (!e) continue;
    const article = ext[e.article] ?? "";
    const allowed = [...[...article.matchAll(/\d[\d,]*(?:\.\d+)?/g)].map((m) => Number(m[0].replace(/,/g, ""))), ...wordNumbers(article), Number(e.date.slice(0, 4)), Number(e.date.slice(5, 7)), Number(e.date.slice(8, 10))];
    desc[it.qid] = { ...it, quoteOk: quoteFound(it.quote, article), unmatched: checkNumbers(`${it.nameJa}\n${it.text}`, allowed, { ignore: (x) => Math.abs(x.value) <= 10 }).unmatched.map((u) => u.raw) };
  }
  writeFileSync(descPath, JSON.stringify(desc, null, 1));
  console.error(`  説明 ${Math.min(k + 12, todo.length)} / ${todo.length}`);
}

// 4b. その国の出来事と、ダーウィンの本文（寄港地ごと）
const Link = z.object({
  items: z.array(
    z.object({
      qid: z.string(),
      darwinPid: z.string().describe("ダーウィンの本文の段落に、この出来事（またはその人物・戦い・地震など）に触れた文がはっきりあれば、その段落の id。なければ空"),
      darwinQuote: z.string().describe("その段落の英文をそのまま写した 1 文か句。なければ空"),
    }),
  ),
});
const linkPath = new URL("data/world-darwin.json", dir);
const links: Record<string, { key: string; items: z.infer<typeof Link>["items"] }> = existsSync(linkPath) ? JSON.parse(readFileSync(linkPath, "utf8")) : {};
for (const s of stops) {
  const local = (picks.get(s.id) ?? []).filter((p) => p.scope === "local");
  const key = local.map((p) => p.ev.qid).join(",");
  if (!local.length || links[s.id]?.key === key) continue;
  const r = await generateObject({
    label: "darwin-voyage-map/world-darwin",
    system: "ダーウィン『ビーグル号航海記』の段落に、渡した出来事（その戦い・反乱・地震・人物など）に触れた文がはっきりあるかを調べる係です。あれば段落の id と英文をそのまま引用し、なければ空にします（無理に結びつけない）。",
    prompt: JSON.stringify({ events: local.map((p) => ({ qid: p.ev.qid, name: p.ev.label, date: p.ev.date, article: (ext[p.ev.article] ?? "").slice(0, 500) })), darwin: s.pids.slice(0, 8).map((id) => ({ id, text: para.get(id) ?? "" })) }),
    schema: Link,
    maxTokens: 1500,
  });
  links[s.id] = { key, items: r.items };
  writeFileSync(linkPath, JSON.stringify(links, null, 1));
}

// 4c. 寄港地ごとにまとめる
const outPath = new URL("data/world.json", dir);
const out: Record<string, { items: Record<string, unknown>[] }> = {};
for (const s of stops) {
  out[s.id] = {
    items: (picks.get(s.id) ?? []).flatMap((p) => {
      const d = desc[p.ev.qid];
      if (!d) return [];
      const l = p.scope === "local" ? links[s.id]?.items.find((x) => x.qid === p.ev.qid) : undefined;
      const darwinText = para.get(l?.darwinPid ?? "") ?? "";
      // 段落と記事に同じ固有名詞（大文字で始まる 5 文字以上。England など、どこにでも出る言葉は除く）があるときだけ、ダーウィンの本文と結びつける
      const shared = [...nouns(darwinText)].filter((w) => nouns(ext[p.ev.article] ?? "").has(w));
      const darwinOk = !l?.darwinQuote || (!!darwinText && quoteFound(l.darwinQuote, darwinText));
      return [
        {
          ...d,
          darwinPid: l?.darwinPid ?? "",
          darwinQuote: l?.darwinQuote ?? "",
          darwinOk,
          darwinLinked: !!l?.darwinQuote && darwinOk && shared.length > 0,
          darwinShared: shared.slice(0, 5),
          scope: p.scope,
          date: p.ev.date,
          yearOnly: p.ev.yearOnly,
          label: p.ev.label,
          article: p.ev.article,
          links: p.ev.links,
        },
      ];
    }),
  };
}
writeFileSync(outPath, JSON.stringify(out, null, 1));
const all = Object.values(out).flatMap((x) => x.items) as { scope: string; quoteOk: boolean; unmatched: string[]; darwinQuote: string; darwinOk: boolean; darwinLinked: boolean }[];
const uniq = Object.values(desc);
console.error(
  `出来事の説明 ${uniq.length} 件（引用が記事にない ${uniq.filter((x) => !x.quoteOk).length}・材料にない数字 ${uniq.reduce((a, x) => a + x.unmatched.length, 0)}）。寄港地の候補 ${all.length}（その国 ${all.filter((x) => x.scope === "local").length}）。ダーウィンの本文に触れた ${all.filter((x) => x.darwinQuote).length}（引用が本文にない ${all.filter((x) => !x.darwinOk).length}・固有名詞が合わず外した ${all.filter((x) => x.darwinQuote && x.darwinOk && !x.darwinLinked).length}）`,
);
