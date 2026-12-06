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
import { AREAS, RADIUS } from "../lib/areas.js";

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

// ---------- 3. 昔の建物の階数（AI が地図帳から読んだもの） ----------
// 正解：今も残っていて、地図の年より前に建った建物の、NYC の土地台帳（MapPLUTO）の階数
//   昔の建物の中心を含む今の建物（NYC Building Footprints）を探し、建った年 ≦ 地図の年 なら同じ建物とみなす
if (existsSync(new URL("public/data/old-buildings.json", dir))) {
  console.log("\n## 3. 昔の建物の階数（地図帳の書き込みを AI が読んだもの）\n");
  const UA = "advent-2026/old-map-walk (https://github.com/zzzzico12/claude)";
  // NYC Open Data はときどき 503 を返すので、少し待ってやり直す
  const getRows = async (url: string): Promise<unknown[]> => {
    for (let k = 0; ; k++) {
      const r = await fetch(url, { headers: { "User-Agent": UA } });
      const d = r.ok ? await r.json() : null;
      if (Array.isArray(d)) return d;
      if (k >= 5) throw new Error(`NYC Open Data ${r.status}`);
      await new Promise((res) => setTimeout(res, 20_000 * (k + 1)));
    }
  };
  type Old = { id: string; ring: [number, number][]; stories: number | null; sheetYear: number | null; texts: string[] };
  const olds: Old[] = JSON.parse(readFileSync(new URL("public/data/old-buildings.json", dir), "utf8"));
  const read = olds.filter((o) => o.stories != null);
  console.log(`- 昔の建物の形 ${olds.length} 棟のうち、階数を読めた ${read.length} 棟（${pct(read.length, olds.length)}）`);
  const cacheNyc = new URL("data/eval-nyc.json", dir);
  type Nyc = { rings: [number, number][][]; year: number | null; bbl: string; heightFt: number };
  let nyc: Nyc[] = existsSync(cacheNyc) ? JSON.parse(readFileSync(cacheNyc, "utf8")) : [];
  if (!nyc.length) {
    for (const a of AREAS) {
      const q = new URLSearchParams({ $where: `within_circle(the_geom, ${a.lat}, ${a.lon}, ${RADIUS + 40})`, $select: "the_geom,height_roof,construction_year,mappluto_bbl", $limit: "5000" });
      const rows = await getRows(`https://data.cityofnewyork.us/resource/5zhs-2jue.json?${q}`);
      for (const r of rows as { the_geom: { type: string; coordinates: unknown }; height_roof?: string; construction_year?: string; mappluto_bbl?: string }[]) {
        const polys = (r.the_geom.type === "MultiPolygon" ? r.the_geom.coordinates : [r.the_geom.coordinates]) as [number, number][][][];
        nyc.push({ rings: polys.map((p) => p[0]), year: r.construction_year ? Number(r.construction_year) : null, bbl: (r.mappluto_bbl ?? "").split(".")[0], heightFt: Number(r.height_roof ?? 0) });
      }
    }
    // MapPLUTO の階数（区画ごと）
    const bbls = [...new Set(nyc.map((n) => n.bbl).filter(Boolean))];
    const floors: Record<string, number> = {};
    for (let k = 0; k < bbls.length; k += 60) {
      const q = new URLSearchParams({ $select: "bbl,numfloors", $where: `bbl in (${bbls.slice(k, k + 60).map((b) => `'${b}'`).join(",")})`, $limit: "5000" });
      const rows = await getRows(`https://data.cityofnewyork.us/resource/64uk-42ks.json?${q}`);
      for (const r of rows as { bbl: string; numfloors?: string }[]) floors[String(r.bbl).split(".")[0]] = Number(r.numfloors);
    }
    nyc = nyc.map((n) => ({ ...n, floors: floors[n.bbl] ?? null }));
    writeFileSync(cacheNyc, JSON.stringify(nyc));
  }
  const inPoly = ([x, y]: [number, number], ring: [number, number][]) => {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i], [xj, yj] = ring[j];
      if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  };
  const center = (r: [number, number][]): [number, number] => [r.slice(0, -1).reduce((s, p) => s + p[0], 0) / (r.length - 1), r.slice(0, -1).reduce((s, p) => s + p[1], 0) / (r.length - 1)];
  const pairs: { ai: number; truth: number; texts: string[] }[] = [];
  for (const o of read) {
    const c = center(o.ring);
    const n = nyc.find((x) => x.rings.some((r) => inPoly(c, r))) as (Nyc & { floors?: number | null }) | undefined;
    // 建った年が地図の年より前（同じ建物が今も残っている）で、台帳の階数があるもの。NYC の建った年は「1900」「1910」のような丸めた値が多いので、地図の年より前に限る
    if (!n || n.year == null || n.year <= 0 || n.year > (o.sheetYear ?? 0) || !n.floors) continue;
    pairs.push({ ai: o.stories!, truth: Math.round(n.floors), texts: o.texts });
  }
  const med = median(pairs.map((p) => p.ai));
  const exact = pairs.filter((p) => p.ai === p.truth).length,
    near1 = pairs.filter((p) => Math.abs(p.ai - p.truth) <= 1).length,
    base = pairs.filter((p) => p.truth === Math.round(med)).length,
    base1 = pairs.filter((p) => Math.abs(p.truth - Math.round(med)) <= 1).length;
  console.log(`- 今も残っている（台帳の建った年が地図の年以前）とみなせて、台帳の階数がある建物：${pairs.length} 棟`);
  console.log(`| くらべ方 | ぴったり | ±1 階 |\n| --- | --- | --- |`);
  console.log(`| AI が地図帳から読んだ階数 | ${pct(exact, pairs.length)}（${exact}） | ${pct(near1, pairs.length)}（${near1}） |`);
  console.log(`| すべて ${Math.round(med)} 階とする（読んだ階数の中央値） | ${pct(base, pairs.length)} | ${pct(base1, pairs.length)} |`);
  const diffs = new Map<number, number>();
  for (const p of pairs) diffs.set(p.ai - p.truth, (diffs.get(p.ai - p.truth) ?? 0) + 1);
  console.log(`- AI − 台帳 の分布：${[...diffs].sort((a, b) => a[0] - b[0]).map(([d, n]) => `${d > 0 ? "+" : ""}${d}: ${n}`).join("・")}`);
  const off = pairs.filter((p) => Math.abs(p.ai - p.truth) >= 3).slice(0, 8);
  if (off.length) console.log("大きくちがう例：\n" + off.map((p) => `  - AI ${p.ai}（書き込み ${p.texts.join("・")}）・台帳 ${p.truth}`).join("\n"));
}
