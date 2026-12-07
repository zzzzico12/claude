// 画面用のデータを作る（pnpm build-data）→ public/data/voyage.json
//
// - 寄港地（data/stops.json）に、日本語の要約（data/summaries.json）と、本文の段落（原文）と、標本を付ける
// - 標本の割り当て：標本の位置（緯度経度、なければ採集地の位置 data/specimen-places.json）から 300 km 以内の寄港地のうち、
//   年月がいちばん近いもの（年月がなければいちばん近いもの）。位置がなければ、国と年月が合う寄港地
// - 画像は GBIF の縮小画像（https://api.gbif.org/v1/image/cache/200x/occurrence/<key>/media/<画像の URL の MD5>）
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { parseBook } from "../lib/text.js";
import { distKm } from "../lib/voyage.js";

const dir = new URL("../", import.meta.url);
const read = (p: string) => JSON.parse(readFileSync(new URL(p, dir), "utf8"));
const book = parseBook(readFileSync(new URL("data/src/pg944.txt", dir), "utf8"));
const para = new Map(book.flatMap((c) => c.paragraphs.map((p) => [p.id, p.text] as const)));
const chapterTitle = new Map(book.map((c) => [c.n, c.title]));

type Stop = { id: number; name: string; asWritten: string; country: string; lat: number; lon: number; from: { y: number; m: number; d: number }; to: { y: number; m: number; d: number }; pids: string[]; points: { name: string; modern: string; lat: number; lon: number; kind: string }[] };
const { stops }: { stops: Stop[] } = read("data/stops.json");
const sums: Record<string, { nameJa: string; headline: string; sentences: { text: string; pid: string; quote: string }[]; badQuotes: number[]; unmatchedNumbers: string[] }> = read("data/summaries.json");
type Sp = { key: number; name: string; vernacular: string | null; kingdom: string | null; class: string | null; family: string | null; basis: string; eventDate: string | null; year: number | null; month: number | null; locality: string | null; island: string | null; country: string | null; lat: number | null; lon: number | null; institution: string | null; catalog: string | null; dataset: string | null; license: string | null; media: string[] };
const specimens: Sp[] = read("data/specimens.json");
const places: Record<string, { lat: number; lon: number; modern: string; via: string } | null> = read("data/specimen-places.json");
type Img = { thumb: string; w: number; h: number; title: string; date: string; artist: string; license: string; page: string; kind: "old" | "now" };
const images: Record<string, { old: Img[]; now: Img | null }> = read("data/images.json");
// 当時の絵の日付の欄には、Commons に上げた日（2009 年など）が入っていることがある。1900 年以降なら出さない
const oldDate = (x: Img) => {
  const y = Number(x.date.match(/\b(1[5-9]\d\d|20\d\d)\b/)?.[1] ?? 0);
  return x.kind === "old" && y >= 1900 ? "" : x.date.slice(0, 30);
};
// このころの世界（data/world.json）。同じ出来事は 1 つの寄港地にだけ出す：
// ダーウィンの本文が触れている寄港地 → 期間に出来事の月が入る寄港地 → 月の差がいちばん小さい寄港地 → 航海の順で最初
type W = { qid: string; nameJa: string; text: string; quote: string; quoteOk: boolean; darwinPid: string; darwinQuote: string; darwinLinked: boolean; scope: "local" | "home" | "world"; date: string; yearOnly: boolean; label: string; article: string; links: number };
const world: Record<string, { items: W[] }> = read("data/world.json");
const placeOf = new Map<string, { id: number; rank: number[] }>();
/** 数の並びを前から順にくらべる */
const lexLess = (a: number[], b: number[]) => {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] < b[i];
  return false;
};
for (const st of stops)
  for (const w of world[st.id]?.items ?? []) {
    const t = Number(w.date.slice(0, 4)) * 12 + Number(w.date.slice(5, 7));
    const a = st.from.y * 12 + st.from.m,
      b = st.to.y * 12 + st.to.m;
    const gap = w.yearOnly ? 0 : t < a ? a - t : t > b ? t - b : 0;
    const rank = [w.darwinLinked ? 0 : 1, w.scope === "local" ? 0 : 1, gap, st.id];
    const cur = placeOf.get(w.qid);
    if (!cur || lexLess(rank, cur.rank)) placeOf.set(w.qid, { id: st.id, rank });
  }
// その国の出来事は、いちばん合う寄港地に 1 回。イギリス・世界の出来事は、航海の順にたどり、まだ出していないものを 1 件ずつ
// （期間に入るもの → 言語版の多いもの）
const used = new Set<string>();
const homeWorld = new Map<number, W[]>();
for (const st of stops) {
  const picked: W[] = [];
  for (const sc of ["home", "world"] as const) {
    const c = (world[st.id]?.items ?? []).filter((w) => w.scope === sc && w.quoteOk && !used.has(w.qid) && placeOf.get(w.qid)?.rank[1] !== 0);
    const t = (w: W) => Number(w.date.slice(0, 4)) * 12 + Number(w.date.slice(5, 7));
    const inPeriod = (w: W) => w.yearOnly || (t(w) >= st.from.y * 12 + st.from.m - 1 && t(w) <= st.to.y * 12 + st.to.m + 1);
    const best = c.sort((a, b) => Number(inPeriod(b)) - Number(inPeriod(a)) || b.links - a.links)[0];
    if (best) {
      used.add(best.qid);
      picked.push(best);
    }
  }
  homeWorld.set(st.id, picked);
}
const toOut = (w: W) => ({
  nameJa: w.nameJa,
  text: w.text,
  quote: w.quote,
  scope: w.scope,
  date: w.date,
  yearOnly: w.yearOnly,
  url: `https://en.wikipedia.org/wiki/${w.article}`,
  darwin: w.darwinLinked ? { pid: w.darwinPid, quote: w.darwinQuote } : null,
});
const worldOf = (id: number) => [
  ...(world[id]?.items ?? []).filter((w) => w.scope === "local" && w.quoteOk && placeOf.get(w.qid)?.id === id).map(toOut),
  ...(homeWorld.get(id) ?? []).map(toOut),
];
const timeline: Record<string, unknown[]> = read("data/timeline.json");
const img = (x: Img) => ({ thumb: x.thumb, w: x.w, h: x.h, title: x.title.slice(0, 120), date: oldDate(x), artist: x.artist.slice(0, 80), license: x.license, page: x.page, kind: x.kind });

const ym = (y: number, m: number) => y * 12 + m;
const norm = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z]/g, "");
const sameCountry = (a: string, b: string) => !!a && !!b && (norm(a) === norm(b) || norm(a).includes(norm(b)) || norm(b).includes(norm(a)) || (norm(a) === "caboverde" && norm(b) === "capeverde"));
/** 年月が寄港地の期間からどれだけ離れているか（月）。年月がなければ 0 */
function monthGap(s: Sp, st: Stop): number {
  if (!s.year) return 0;
  if (!s.month) return s.year < st.from.y ? (st.from.y - s.year) * 12 : s.year > st.to.y ? (s.year - st.to.y) * 12 : 0;
  const t = ym(s.year, s.month);
  return t < ym(st.from.y, st.from.m) ? ym(st.from.y, st.from.m) - t : t > ym(st.to.y, st.to.m) ? t - ym(st.to.y, st.to.m) : 0;
}

const assigned = new Map<number, Sp[]>();
let byCoord = 0,
  byPlace = 0,
  byCountry = 0,
  none = 0;
for (const s of specimens) {
  const p = s.lat != null && s.lon != null ? { lat: s.lat, lon: s.lon } : places[`${s.locality ?? ""}|${s.island ?? ""}|${s.country ?? ""}`];
  let best: Stop | undefined;
  if (p) {
    const c = stops.map((st) => ({ st, d: distKm(st, p), g: monthGap(s, st) })).filter((x) => x.d <= 300);
    best = c.sort((a, b) => a.g - b.g || a.d - b.d)[0]?.st;
    if (best) s.lat != null ? byCoord++ : byPlace++;
  }
  if (!best && s.country && s.year) {
    const c = stops.filter((st) => sameCountry(st.country, s.country!)).map((st) => ({ st, g: monthGap(s, st) }));
    const b = c.sort((a, b) => a.g - b.g)[0];
    if (b && b.g <= 2) {
      best = b.st;
      byCountry++;
    }
  }
  if (!best) {
    none++;
    continue;
  }
  assigned.set(best.id, [...(assigned.get(best.id) ?? []), s]);
}

const thumb = (s: Sp) => (s.media[0] ? `https://api.gbif.org/v1/image/cache/200x/occurrence/${s.key}/media/${createHash("md5").update(s.media[0]).digest("hex")}` : null);
const licenseShort = (l: string | null) => (!l ? "" : /zero|cc0/i.test(l) ? "CC0" : /by-nc/i.test(l) ? "CC BY-NC 4.0" : /by\/4/i.test(l) ? "CC BY 4.0" : l.replace(/^https?:\/\//, ""));

const out = stops.map((st) => {
  const sm = sums[st.id];
  // 画像のあるもの・学名のあるものを先に
  const sp = (assigned.get(st.id) ?? []).sort((a, b) => Number(!!b.media[0]) - Number(!!a.media[0]) || Number(!!b.name) - Number(!!a.name) || (a.name < b.name ? -1 : 1));
  return {
    id: st.id,
    name: st.name,
    nameJa: sm?.nameJa ?? st.name,
    asWritten: st.asWritten,
    country: st.country,
    lat: Math.round(st.lat * 1e4) / 1e4,
    lon: Math.round(st.lon * 1e4) / 1e4,
    from: st.from,
    to: st.to,
    places: [...new Map(st.points.map((p) => [p.name, { name: p.name, modern: p.modern, lat: Math.round(p.lat * 1e4) / 1e4, lon: Math.round(p.lon * 1e4) / 1e4 }])).values()],
    headline: sm?.headline ?? "",
    sentences: (sm?.sentences ?? []).map((x, i) => ({ ...x, quoteOk: !sm.badQuotes.includes(i) })),
    unmatchedNumbers: sm?.unmatchedNumbers ?? [],
    // 原文：要約が引いた段落（章の題つき）
    passages: [...new Set((sm?.sentences ?? []).map((x) => x.pid))].map((pid) => ({ pid, chapter: chapterTitle.get(Number(pid.split("-")[0])), text: para.get(pid) ?? "" })),
    // 当時の絵（Commons のパブリックドメイン）と今の写真（Wikidata の代表画像）
    images: [...(images[st.id]?.old ?? []).slice(0, 3).map(img), ...(images[st.id]?.now ? [img(images[st.id].now!)] : [])],
    // このころの世界（data/timeline.json：Wikidata の出来事と Wikipedia の年の記事から、航海の順に割り振ったもの）
    world: timeline[st.id] ?? [],
    specimenCount: sp.length,
    specimens: sp.slice(0, 40).map((s) => ({
      key: s.key,
      name: s.name,
      kingdom: s.kingdom,
      group: s.class ?? s.family ?? "",
      date: s.eventDate,
      locality: s.locality,
      institution: s.institution,
      dataset: s.dataset,
      license: licenseShort(s.license),
      thumb: thumb(s),
    })),
  };
});
mkdirSync(new URL("public/data/", dir), { recursive: true });
writeFileSync(new URL("public/data/voyage.json", dir), JSON.stringify({ stops: out }));
writeFileSync(new URL("data/specimen-stats.json", dir), JSON.stringify({ total: specimens.length, byCoord, byPlace, byCountry, none, stopsWith: out.filter((s) => s.specimenCount).length }));
console.error(`寄港地 ${out.length}。標本 ${specimens.length} のうち、緯度経度で ${byCoord}・採集地の名前で ${byPlace}・国と年月で ${byCountry} を割り当て、割り当てられなかった ${none}`);
console.error(`標本のある寄港地 ${out.filter((s) => s.specimenCount).length}。多い順：${[...out].sort((a, b) => b.specimenCount - a.specimenCount).slice(0, 8).map((s) => `${s.nameJa} ${s.specimenCount}`).join("・")}`);
