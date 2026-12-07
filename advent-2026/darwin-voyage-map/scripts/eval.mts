// 評価（pnpm eval）。正解は既知の航路（eval/route.json：Wikipedia「Second voyage of HMS Beagle」の寄港地 49 か所）
//
// 1. 地名の位置：正解の寄港地と同じ名前の場所（本文の書き方か今の名前が合うもの）を、正解から 100 km 以内に置けたか。
//    AI の「今の名前と国」で引いたもの と、本文の書き方のまま引いたもの（くらべる相手）
// 2. 航路の網羅：正解の寄港地のうち、作った寄港地が 150 km 以内にある割合（年月も 1 か月以内か）
// 3. 寄港地の確かさ：作った寄港地のうち、正解の寄港地から 300 km 以内のもの（内陸の旅は正解にない所もある）
// 4. 年月：同じ名前の場所の年月が、正解と 1 か月以内か（本文に書いてある／前後から推定／引き継ぎ 別に）
import { existsSync, readFileSync } from "node:fs";
import { distKm } from "../lib/voyage.js";

const dir = new URL("../", import.meta.url);
type G = { name: string; q: string; ym: string; also?: string[]; lat: number; lon: number };
const route: G[] = JSON.parse(readFileSync(new URL("eval/route.json", dir), "utf8")).stops;
type V = { pid: string; name: string; modern: string; year: number | null; month: number | null; dateBasis: string };
const visits: V[] = JSON.parse(readFileSync(new URL("data/visits.json", dir), "utf8"));
type H = { lat: number; lon: number } | null;
const geo: Record<string, { modern: H; asWritten: H }> = JSON.parse(readFileSync(new URL("data/geo.json", dir), "utf8"));
type S = { name: string; lat: number; lon: number; from: { y: number; m: number }; to: { y: number; m: number }; points: { y: number; m: number; basis: string; name: string; modern: string }[] };
const { stops }: { stops: S[] } = JSON.parse(readFileSync(new URL("data/stops.json", dir), "utf8"));
const pct = (a: number, b: number) => (b ? `${((100 * a) / b).toFixed(0)}%` : "-");
const ym = (s: string) => {
  const [y, m] = s.split("-").map(Number);
  return y * 12 + m;
};

// 名前が合うか：記号・アクセント・「the」をならした名前全体が、正解の名前（「Bahia (Salvador)」なら Bahia と Salvador）か検索語と同じ
const norm = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z ]/g, " ")
    .replace(/\b(the|of)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
// 検索語に「, 国」が付いているもの（Port Louis, Falkland Islands）は、同じ名前の別の場所（モーリシャスの Port Louis）と取り違えるので名前に使わない
const aliases = (g: G) => new Set([...(g.q.includes(",") ? [] : [g.q]), ...g.name.split(/[()]/)].map((x) => norm(x)).filter(Boolean));
const nameMatch = (g: G, a: string) => aliases(g).has(norm(a));

console.log("## 1. 地名の位置（正解の寄港地と同じ名前の場所）\n");
let n = 0,
  okModern = 0,
  okWritten = 0,
  foundWritten = 0;
const bad: string[] = [];
const dateRows: { basis: string; diff: number }[] = [];
for (const g of route) {
  for (const v of visits) {
    if (!nameMatch(g, v.name) && !nameMatch(g, v.modern)) continue;
    const h = geo[`${v.pid}|${v.name}`];
    if (!h) continue;
    n++;
    const dm = h.modern ? distKm(h.modern, g) : Infinity;
    const dw = h.asWritten ? distKm(h.asWritten, g) : Infinity;
    if (dm <= 100) okModern++;
    if (h.asWritten) foundWritten++;
    if (dw <= 100) okWritten++;
    if (dw > 100 && dm <= 100) bad.push(`「${v.name}」：本文の書き方のままでは ${Number.isFinite(dw) ? `${Math.round(dw).toLocaleString()} km ずれ` : "見つからない"} → 今の名前「${v.modern}」で ${Math.round(dm)} km`);
    if (dm > 100) bad.push(`「${v.name}」→「${v.modern}」：今の名前でも ${Number.isFinite(dm) ? `${Math.round(dm).toLocaleString()} km ずれ` : "見つからない"}`);
    // 年月は、記事に書かれた訪問（1 回目と also）のうち、いちばん近いものとの差
    if (v.year && v.month) dateRows.push({ basis: v.dateBasis, diff: Math.min(...[g.ym, ...(g.also ?? [])].map((x) => Math.abs(v.year! * 12 + v.month! - ym(x)))) });
  }
}
console.log(`- くらべた場所：${n}（正解 ${route.length} か所のどれかと名前が合うもの）\n`);
console.log("| 引き方 | 100 km 以内 |\n| --- | --- |");
console.log(`| AI の今の名前と国で（このアプリ） | **${pct(okModern, n)}**（${okModern} / ${n}） |`);
console.log(`| 本文の書き方のまま（くらべる相手） | ${pct(okWritten, n)}（${okWritten} / ${n}。見つからない ${n - foundWritten}） |`);
console.log("\n例：");
for (const b of [...new Set(bad)].slice(0, 14)) console.log(`- ${b}`);

console.log("\n## 2. 航路の網羅（正解の寄港地の近くに、作った寄港地があるか）\n");
let near = 0,
  nearDate = 0;
const miss: string[] = [];
for (const g of route) {
  const c = stops.map((s) => ({ s, d: distKm(s, g) })).filter((x) => x.d <= 150);
  if (!c.length) {
    miss.push(`${g.ym} ${g.name}`);
    continue;
  }
  near++;
  if (c.some(({ s }) => ym(g.ym) >= s.from.y * 12 + s.from.m - 1 && ym(g.ym) <= s.to.y * 12 + s.to.m + 1)) nearDate++;
}
console.log(`- 正解 ${route.length} か所のうち、150 km 以内に寄港地がある：**${near}（${pct(near, route.length)}）**、そのうち年月も 1 か月以内：${nearDate}（${pct(nearDate, route.length)}）`);
console.log(`- 拾えなかった：${miss.join("・")}`);

console.log("\n## 3. 寄港地の確かさ（作った寄港地が、正解の寄港地から 300 km 以内か）\n");
const within = stops.filter((s) => route.some((g) => distKm(s, g) <= 300));
console.log(`- 作った寄港地 ${stops.length} のうち ${within.length}（${pct(within.length, stops.length)}）`);
const far = stops.filter((s) => !route.some((g) => distKm(s, g) <= 300));
console.log(`- 遠いもの：${far.map((s) => `${s.from.y}-${s.from.m} ${s.name}（${Math.round(Math.min(...route.map((g) => distKm(s, g))))} km）`).join("・")}`);

console.log("\n## 4. 年月（同じ名前の場所の年月と、正解の年月の差）\n");
console.log("| 年月の出どころ | 場所 | 1 か月以内 | 同じ月 |\n| --- | --- | --- | --- |");
for (const b of ["text", "context", "all"]) {
  const r = dateRows.filter((x) => b === "all" || x.basis === b);
  console.log(`| ${{ text: "本文に書いてある", context: "前後から推定（AI）", all: "**合わせて**" }[b]} | ${r.length} | ${pct(r.filter((x) => x.diff <= 1).length, r.length)} | ${pct(r.filter((x) => x.diff === 0).length, r.length)} |`);
}
if (existsSync(new URL("data/summaries.json", dir))) {
  console.log("\n## 5. 日本語の要約の照合\n");
  const sums: Record<string, { sentences: unknown[]; badQuotes: number[]; unmatchedNumbers: string[] }> = JSON.parse(readFileSync(new URL("data/summaries.json", dir), "utf8"));
  const v = Object.values(sums);
  const sent = v.reduce((a, x) => a + x.sentences.length, 0);
  console.log(`- 寄港地 ${v.length}・${sent} 文。引用が本文にそのままある：${sent - v.reduce((a, x) => a + x.badQuotes.length, 0)} / ${sent}。材料にない数字：${v.reduce((a, x) => a + x.unmatchedNumbers.length, 0)}`);
}
if (existsSync(new URL("data/specimen-stats.json", dir))) {
  const st = JSON.parse(readFileSync(new URL("data/specimen-stats.json", dir), "utf8"));
  console.log("\n## 6. 標本の割り当て\n");
  console.log(`- 標本 ${st.total} 件：緯度経度で ${st.byCoord}・採集地の名前で ${st.byPlace}・国と年月で ${st.byCountry}、割り当てられなかった ${st.none}（${pct(st.none, st.total)}）。標本のある寄港地 ${st.stopsWith}`);
}

if (existsSync(new URL("data/timeline.json", dir))) {
  console.log("\n## 7. このころの世界\n");
  const tl: Record<string, { scope: string; unmatched: string[]; darwin: unknown; date: string; yearOnly: boolean }[]> = JSON.parse(readFileSync(new URL("data/timeline.json", dir), "utf8"));
  const all = Object.values(tl).flat();
  const c = (sc: string) => all.filter((x) => x.scope === sc).length;
  console.log(`- 寄港地 ${Object.keys(tl).length} に ${all.length} 件（この国 ${c("local")}・イギリス ${c("home")}・科学 ${c("science")}・世界 ${c("world")}）。出来事のない寄港地 ${Object.values(tl).filter((x) => !x.length).length}`);
  console.log(`- 日本語の説明の数字が、もとの英文（記事の冒頭・年の記事の行）にない：${all.reduce((a, x) => a + x.unmatched.length, 0)}`);
  console.log(`- ダーウィンの本文にも書かれている出来事：${all.filter((x) => x.darwin).length}`);
  // 寄港地の期間との月の差（日付のある出来事）
  const { stops: ss }: { stops: { id: number; from: { y: number; m: number }; to: { y: number; m: number } }[] } = JSON.parse(readFileSync(new URL("data/stops.json", dir), "utf8"));
  const gaps: number[] = [];
  for (const s of ss)
    for (const x of tl[s.id] ?? []) {
      if (x.yearOnly || !Number(x.date.slice(5, 7))) continue;
      const t = Number(x.date.slice(0, 4)) * 12 + Number(x.date.slice(5, 7));
      const a = s.from.y * 12 + s.from.m,
        b = s.to.y * 12 + s.to.m;
      gaps.push(t < a ? a - t : t > b ? t - b : 0);
    }
  console.log(`- 月の分かる出来事 ${gaps.length} 件のうち、寄港地の期間に入る ${gaps.filter((g) => g === 0).length}・前後 1 か月 ${gaps.filter((g) => g <= 1).length}・前後 2 か月 ${gaps.filter((g) => g <= 2).length}`);
}
