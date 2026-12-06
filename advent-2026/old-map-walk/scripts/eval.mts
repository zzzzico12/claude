// 評価（pnpm eval）
//
// 1. 位置合わせのずれ：古地図の基準点（GCP。今も残る道の角などに打たれた点）を 1 つずつ外し、残りの点で式を作り直して、
//    外した点が今の地図の位置から何 m ずれるかを測る（leave-one-out）。地図帳・年代ごとにまとめる
// 2. AI の語り：マンハッタンの 30 か所 × その場所の古地図の年で語らせ、
//    ① 引用が Wikipedia の記事の本文にそのままあるか ② 語りの数字が材料（記事・Wikidata の年）にあるか
//    ③「今もある／今はない」を、Wikidata の年から決めた status と食い違えて書いていないか をコードで照合する
//    （--no-story で 2 を飛ばす。結果は data/eval-story.json にキャッシュ）
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { fitAffine, leaveOneOut, median, metersPerPixel, quantile, residuals, type Gcp } from "../lib/geo.js";
import { tellStory, verify, type StoryResult } from "../lib/story.js";
import { nearby, statusAt } from "../lib/wiki.js";

const dir = new URL("../", import.meta.url);
type Sheet = { id: string; year: number; title: string; volume: string; publisher: string; bbox: number[]; map: { gcps: { resource: [number, number]; geo: [number, number] }[] } };
const sheets: Sheet[] = JSON.parse(readFileSync(new URL("public/data/maps.json", dir), "utf8"));
const f1 = (x: number) => (Number.isFinite(x) ? x.toFixed(1) : "-");
const pct = (a: number, b: number) => (b ? `${((100 * a) / b).toFixed(1)}%` : "-");

// ---------- 1. 位置合わせのずれ ----------
console.log("## 1. 位置合わせのずれ（基準点を 1 つ外したときのずれ）\n");
type Row = { s: Sheet; loo: number[]; fit: number[]; mpp: number; n: number };
const rows: Row[] = [];
for (const s of sheets) {
  const gcps: Gcp[] = s.map.gcps.map((g) => ({ px: g.resource, geo: g.geo }));
  const t = fitAffine(gcps);
  if (!t) continue;
  rows.push({ s, loo: leaveOneOut(gcps), fit: residuals(gcps), mpp: metersPerPixel(t, gcps[0].geo[1]), n: gcps.length });
}
const withLoo = rows.filter((r) => r.loo.length);
const allLoo = withLoo.flatMap((r) => r.loo);
const nGcp = rows.map((r) => r.n);
console.log(`- 地図：${rows.length} 枚。基準点 ${nGcp.reduce((a, b) => a + b, 0)} 個（1 枚あたり 中央値 ${median(nGcp)}）。4 点以上あって測れたもの ${withLoo.length} 枚・${allLoo.length} 点`);
console.log(`- 1 画素の大きさ：中央値 ${(median(rows.map((r) => r.mpp)) * 100).toFixed(1)} cm\n`);
console.log("| 年代 | 地図 | 測れた点 | ずれの中央値 | 90% の点が収まる | 10 m 以内 | 当てはめの残り（中央値） |");
console.log("| --- | --- | --- | --- | --- | --- | --- |");
const decades = [...new Set(rows.map((r) => Math.floor(r.s.year / 10) * 10))].sort();
for (const d of [...decades, -1]) {
  const rs = d < 0 ? rows : rows.filter((r) => Math.floor(r.s.year / 10) * 10 === d);
  const loo = rs.flatMap((r) => r.loo),
    fit = rs.flatMap((r) => r.fit);
  console.log(
    `| ${d < 0 ? "**合わせて**" : `${d} 年代`} | ${rs.length} | ${loo.length} | ${f1(median(loo))} m | ${f1(quantile(loo, 0.9))} m | ${pct(loo.filter((x) => x <= 10).length, loo.length)} | ${f1(median(fit))} m |`,
  );
}
// 発行元ごと
console.log("\n| 発行元 | 地図 | 測れた点 | ずれの中央値 | 90% |");
console.log("| --- | --- | --- | --- | --- |");
const pubs = new Map<string, Row[]>();
for (const r of rows) pubs.set(r.s.publisher || "?", [...(pubs.get(r.s.publisher || "?") ?? []), r]);
for (const [p, rs] of [...pubs].sort((a, b) => b[1].length - a[1].length).slice(0, 8)) {
  const loo = rs.flatMap((r) => r.loo);
  console.log(`| ${p} | ${rs.length} | ${loo.length} | ${f1(median(loo))} m | ${f1(quantile(loo, 0.9))} m |`);
}
// 大きくずれた地図
const worst = withLoo
  .map((r) => ({ r, m: Math.max(...r.loo) }))
  .sort((a, b) => b.m - a.m)
  .slice(0, 5);
console.log("\n大きくずれた基準点のある地図：");
for (const { r, m } of worst) console.log(`- ${r.s.year} ${r.s.title}（基準点 ${r.n}、最大 ${f1(m)} m） https://annotations.allmaps.org/maps/${r.s.id}`);

// ---------- 2. AI の語り ----------
if (!process.argv.includes("--no-story")) {
  console.log("\n## 2. AI の語り\n");
  // 古地図のある場所から 30 か所（緯度で南から北へ均等に）。年はその場所の地図の年
  const pts = [...sheets].sort((a, b) => a.bbox[1] - b.bbox[1]);
  const pick: Sheet[] = [];
  for (let k = 0; k < 30; k++) pick.push(pts[Math.floor(((k + 0.5) * pts.length) / 30)]);
  const cachePath = new URL("data/eval-story.json", dir);
  const cache: Record<string, StoryResult> = existsSync(cachePath) ? JSON.parse(readFileSync(cachePath, "utf8")) : {};
  let sent = 0,
    cited = 0,
    quoteOk = 0,
    numBad = 0,
    stories = 0,
    statusBad = 0,
    statusBadWd = 0,
    statusChecked = 0;
  const bad: string[] = [];
  for (const s of pick) {
    const lat = Math.round(((s.bbox[1] + s.bbox[3]) / 2) * 1000) / 1000,
      lon = Math.round(((s.bbox[0] + s.bbox[2]) / 2) * 1000) / 1000;
    const key = `${lat},${lon},${s.year}`;
    if (!cache[key]) {
      try {
        cache[key] = await tellStory(await nearby(lat, lon), s.year, `${s.publisher} ${s.title}`);
      } catch (e) {
        console.error(`  ${key}：${e instanceof Error ? e.message : e}`);
        continue;
      }
      writeFileSync(cachePath, JSON.stringify(cache));
    }
    const r = cache[key];
    // 照合はキャッシュした語りに対して毎回やり直す（照合の直しをすぐ反映する）
    Object.assign(r, verify(r.story, r.materials, s.year, `${s.publisher} ${s.title}`));
    stories++;
    const byId = new Map(r.materials.map((m) => [m.id, m]));
    r.story.sentences.forEach((x, i) => {
      sent++;
      if (x.source) {
        cited++;
        if (!r.badQuotes.includes(i)) quoteOk++;
        else bad.push(`引用が見つからない（${key}）：${x.quote.slice(0, 80)}`);
        // ③ 今もある／今はない の食い違い（その文がもとにした記事の status と、文の言い方）
        const m = byId.get(x.source);
        const saysNow = /今も(残|あ|建|見|営|使)|現存|現在も/.test(x.text);
        const saysGone = /今はな|取り壊|解体され|現存しな|姿を消|閉鎖され|廃止され|なくな/.test(x.text);
        if (m && (saysNow || saysGone)) {
          statusChecked++;
          // Wikidata の年だけで決めた status と、記事の本文の「取り壊された・閉鎖された」も見た status の両方で数える
          const wdOnly = statusAt({ built: m.built, gone: m.gone }, s.year);
          const withText = statusAt({ built: m.built, gone: m.gone, extract: m.extract }, s.year);
          const clash = (st: string) => (saysNow && st === "then-only") || (saysGone && st === "then-and-now");
          if (clash(wdOnly)) statusBadWd++;
          if (clash(withText)) {
            statusBad++;
            bad.push(`今と昔の食い違い（${m.title}：${withText}）：${x.text}`);
          }
        }
      }
    });
    const n = r.unmatchedNumbers.length;
    numBad += n;
    if (n) bad.push(`材料にない数字（${key}）：${r.unmatchedNumbers.join("・")}`);
  }
  // 数字の分母：語りに出てきた（照合した）数字の数
  const { checkNumbers } = await import("@advent/ai");
  const { allowedNumbers } = await import("../lib/story.js");
  let nums = 0;
  for (const r of Object.values(cache)) {
    const text = [r.story.headline, ...r.story.sentences.map((s) => s.text)].join("\n");
    nums += checkNumbers(text, allowedNumbers(r.materials, 0), { ignore: (x) => Math.abs(x.value) <= 10 }).checked.length;
  }
  console.log(`- 語り ${stories} 回・${sent} 文（記事にもとづく文 ${cited}）`);
  console.log(`- ① 引用が記事の本文にそのままある：${quoteOk} / ${cited}（${pct(quoteOk, cited)}）`);
  console.log(`- ② 材料にない数字：${numBad} / ${nums}`);
  console.log(`- ③「今もある／今はない」の言い方と、コードが決めた status の食い違い：Wikidata の年だけ ${statusBadWd} / ${statusChecked} 文 → 記事の本文の「取り壊された・閉鎖された」も見ると ${statusBad} / ${statusChecked} 文`);
  if (bad.length) console.log("\n" + bad.map((b) => `  - ${b}`).join("\n"));
}
