// 評価（寸法）：pnpm eval
//
// 1. 寸法の取り出し：美術館の寸法の文章から取り出した高さ・幅を、美術館が別に持っている数値の寸法とくらべる
//    くらべる：AI ＋ 検算（このアプリ）・AI だけ（検算なし）・正規表現（最初の「数 × 数 cm」）
//    合う＝高さ・幅とも 1% か 0.6 cm 以内（シカゴ美術館は数値が整数に切り捨てなので、1 cm 未満の切り捨ても合うとみる）。高さと幅が入れかわっているものは別に数える
//    ※ 美術館の数値の寸法が「額つき」など別の部分のこともある（そのときは文章のどの部分とも合わない、として数える）
// 2. Wikidata の寸法（有名な名画）と、同じ作品の美術館の数値の寸法の食い違い（両方にある作品）
// 3. 3D モデル：画面と同じ作り方で GLB を書き出し、中の頂点の範囲（m）が寸法と合うか
// 4. 縦横の比：寸法の縦横の比と、画像の縦横の比（IIIF・Commons の画像の大きさ）。高さと幅の取りちがえを見つける
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { check, regexDims, type Extracted } from "../lib/dims.js";

const dir = new URL("../", import.meta.url);
const UA = "advent-2026/life-size-art-ar (https://github.com/zzzzico12/claude)";
type Truth = { heightCm: number; widthCm: number; part?: string | null };
const museum: { id: string; museum: string; text: string | null; truth: Truth | null; truths?: Truth[]; wikidata?: string; image: string }[] = JSON.parse(readFileSync(new URL("data/museum.json", dir), "utf8"));
const extracted: Record<string, Extracted> = JSON.parse(readFileSync(new URL("data/extracted.json", dir), "utf8"));
const famous: { id: string; wikidata: string; title: string; heightCm: number; widthCm: number; image: string; commons: string }[] = JSON.parse(readFileSync(new URL("data/famous.json", dir), "utf8"));
const works: { id: string; heightCm: number; widthCm: number; image: string; famous?: boolean }[] = JSON.parse(readFileSync(new URL("public/data/works.json", dir), "utf8"));

// シカゴ美術館の数値の寸法は、cm の小数を切り捨てた整数（文章 89.4 cm → 数値 89）。この館だけ「1 cm 未満の切り捨て」も合うとみる
const near = (a: number, b: number, floor = false) => Math.abs(a - b) <= Math.max(0.6, b * 0.01) || (floor && a - b >= 0 && a - b < 1);
type Verdict = "match" | "swapped" | "wrong" | "none";
const judge = (got: { heightCm: number; widthCm: number } | null, t: Truth, floor = false): Verdict => {
  if (!got) return "none";
  if (near(got.heightCm, t.heightCm, floor) && near(got.widthCm, t.widthCm, floor)) return "match";
  if (near(got.heightCm, t.widthCm, floor) && near(got.widthCm, t.heightCm, floor)) return "swapped";
  return "wrong";
};
const pct = (a: number, b: number) => (b ? `${((a / b) * 100).toFixed(1)}%` : "-");
const lines: string[] = [];
const log = (s = "") => {
  lines.push(s);
  console.log(s);
};

// ---------- 1. 取り出し ----------
const NAME: Record<string, string> = { aic: "シカゴ", met: "メトロポリタン", cma: "クリーブランド", rijks: "アムステルダム" };
// 美術館の数値の寸法は部分ごとにいくつもある（Image・Overall・Framed・drager・painting only など）。どれかと合えば「数字の読み取りは正しい」
// そのうえで、合った部分が額・台紙・表装を含むもの（Framed・mounting・knobs・buitenmaat など）なら「部分の選び方がちがう」
const FRAME = /(?<!un)fram|mount|knob|buitenmaat|outermost|secondary support|with base|including/i;
const rows = museum.filter((m) => m.text && m.truths?.length && extracted[m.id]);
type V2 = "picture" | "frame" | "swapped" | "wrong" | "none";
function judgeAll(got: { heightCm: number; widthCm: number } | null, m: (typeof rows)[number]): V2 {
  if (!got) return "none";
  const floor = m.museum === "aic";
  const hits = m.truths!.filter((t) => judge(got, t, floor) === "match");
  if (hits.length) return hits.some((t) => !FRAME.test(t.part ?? "")) ? "picture" : "frame";
  return m.truths!.some((t) => judge(got, t, floor) === "swapped") ? "swapped" : "wrong";
}
type R = { m: (typeof rows)[number]; ai: V2; shown: boolean; re: V2; why: string[] };
const res: R[] = rows.map((m) => {
  const c = check(extracted[m.id], m.text!);
  return { m, ai: judgeAll(c, m), shown: !!c?.ok, re: judgeAll(regexDims(m.text!), m), why: c?.why ?? ["寸法なし"] };
});
const read = (v: V2) => v === "picture" || v === "frame";
log("### 1. 寸法の文章からの取り出し（美術館の数値の寸法とくらべる）");
log("");
log(`美術館の寸法の文章と数値の寸法の両方がある ${res.length} 点。数字の読み取り＝美術館の数値の寸法（部分ごとにいくつもある）のどれかと合う。絵そのもの＝合った部分が額・台紙・表装を含まない`);
log("");
log("| 美術館 | 点数 | AI ＋ 検算：画面に出した | 出したうち、数字が合う | 出したうち、絵そのものの寸法 | 正規表現：数字が合う | 正規表現：絵そのもの |");
log("| --- | --- | --- | --- | --- | --- | --- |");
for (const mu of [...Object.keys(NAME), "all"]) {
  const g = mu === "all" ? res : res.filter((r) => r.m.museum === mu);
  const sh = g.filter((r) => r.shown);
  log(
    `| ${mu === "all" ? "**合わせて**" : NAME[mu]} | ${g.length} | ${pct(sh.length, g.length)} | ${pct(sh.filter((r) => read(r.ai)).length, sh.length)} | **${pct(sh.filter((r) => r.ai === "picture").length, sh.length)}** | ${pct(g.filter((r) => read(r.re)).length, g.length)} | ${pct(g.filter((r) => r.re === "picture").length, g.length)} |`,
  );
}
const shown = res.filter((r) => r.shown);
const rejected = res.filter((r) => !r.shown);
log("");
log(`- 画面に出したもの ${shown.length} 点のうち、数字が美術館のどの寸法とも合わない ${shown.filter((r) => !read(r.ai)).length}・額や台紙を含む寸法を選んだ ${shown.filter((r) => r.ai === "frame").length}・高さと幅の入れかわり ${shown.filter((r) => r.ai === "swapped").length}`);
log(`- 検算で外したもの ${rejected.length} 点：そのうち数字が絵そのものと合っていた（外さなくてよかった）${rejected.filter((r) => r.ai === "picture").length}・まちがっていた（外して正解）${rejected.filter((r) => r.ai !== "picture").length}`);
log(`- 正規表現：数字が合わない ${res.filter((r) => !read(r.re)).length}（取れない ${res.filter((r) => r.re === "none").length}）・額や台紙を含む寸法を取った ${res.filter((r) => r.re === "frame").length}`);
const whyCount = new Map<string, number>();
for (const r of rejected) for (const w of r.why) whyCount.set(w.replace(/（.*$/, ""), (whyCount.get(w.replace(/（.*$/, "")) ?? 0) + 1);
log(`- 検算で外した理由：${[...whyCount.entries()].sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join("・")}`);
writeFileSync(
  new URL("data/eval-extract.json", dir),
  JSON.stringify(
    res.filter((r) => r.ai !== "picture" || !r.shown).map((r) => ({ id: r.m.id, text: r.m.text, truths: r.m.truths, ex: extracted[r.m.id], ai: r.ai, shown: r.shown, re: r.re, why: r.why })),
    null,
    1,
  ),
);

// ---------- 2. Wikidata と美術館 ----------
log("");
log("### 2. Wikidata の寸法と、美術館の数値の寸法");
log("");
const byWd = new Map(museum.filter((m) => m.wikidata && m.truths?.length).map((m) => [m.wikidata!, m]));
const both = famous.filter((f) => byWd.has(f.wikidata));
if (both.length) {
  log("| 作品 | Wikidata（cm） | 美術館の数値の寸法（部分ごと、cm） |");
  log("| --- | --- | --- |");
  for (const f of both) {
    const ts = byWd.get(f.wikidata)!.truths!;
    log(`| ${f.title} | ${f.heightCm} × ${f.widthCm} | ${ts.map((t) => `${t.part ?? "（名前なし）"}：${t.heightCm} × ${t.widthCm}`).join("、")} |`);
  }
} else log("（両方にある作品はなかった）");

// ---------- 3. 3D モデル ----------
// GLTFExporter は FileReader を使う。Node にはないので、Blob から読むだけのものを用意する
class FR {
  result: ArrayBuffer | string | null = null;
  onloadend: (() => void) | null = null;
  readAsArrayBuffer(b: Blob) {
    void b.arrayBuffer().then((x) => {
      this.result = x;
      this.onloadend?.();
    });
  }
  readAsDataURL(b: Blob) {
    void b.arrayBuffer().then((x) => {
      this.result = `data:${b.type};base64,${Buffer.from(x).toString("base64")}`;
      this.onloadend?.();
    });
  }
}
(globalThis as unknown as { FileReader: unknown }).FileReader = FR;
const { paintingGlb, glbExtent, DEPTH_M } = await import("../lib/painting.js");
let maxErr = 0,
  n3 = 0;
for (const w of works) {
  const glb = await paintingGlb(w.widthCm, w.heightCm, null);
  const e = glbExtent(glb);
  maxErr = Math.max(maxErr, Math.abs(e.x * 100 - w.widthCm), Math.abs(e.y * 100 - w.heightCm), Math.abs(e.z - DEPTH_M) * 100);
  n3++;
}
log("");
log("### 3. 書き出した 3D モデル（GLB）の大きさ");
log("");
log(`画面の全 ${n3} 点の GLB を書き出し、頂点の範囲（m）を寸法とくらべた：いちばん大きい差 ${(maxErr * 10).toFixed(4)} mm（GLB は 32 ビットの小数なので、0 にはならない）`);

// ---------- 4. 縦横の比 ----------
log("");
log("### 4. 寸法の縦横の比と、画像の縦横の比");
log("");
async function json(url: string) {
  // 通信が切れることがある（評価の途中で止めない）
  try {
    const r = await fetch(url, { headers: { "User-Agent": UA, "AIC-User-Agent": UA } });
    return r.ok ? await r.json() : null;
  } catch {
    return null;
  }
}
const sizeCache = new URL("data/image-sizes.json", dir);
const sizes: Record<string, [number, number] | null> = existsSync(sizeCache) ? JSON.parse(readFileSync(sizeCache, "utf8")) : {};
// Commons：50 件ずつ
const commons = works.filter((w) => w.famous && !(w.id in sizes));
for (let k = 0; k < commons.length; k += 50) {
  const b = commons.slice(k, k + 50);
  const titles = b.map((w) => "File:" + decodeURIComponent(w.image.split("/Special:FilePath/")[1].split("?")[0]).replace(/_/g, " "));
  const j = await json(`https://commons.wikimedia.org/w/api.php?action=query&prop=imageinfo&iiprop=size&format=json&titles=${encodeURIComponent(titles.join("|"))}`);
  const pages = Object.values(j?.query?.pages ?? {}) as { title: string; imageinfo?: { width: number; height: number }[] }[];
  const norm = new Map(((j?.query?.normalized ?? []) as { from: string; to: string }[]).map((x) => [x.to, x.from]));
  for (const p of pages) {
    const from = norm.get(p.title) ?? p.title;
    const w = b[titles.indexOf(from)];
    if (w && p.imageinfo?.[0]) sizes[w.id] = [p.imageinfo[0].width, p.imageinfo[0].height];
  }
}
// IIIF（シカゴ・アムステルダム）：info.json。多いので 300 点まで
const iiif = works.filter((w) => !w.famous && /\/iiif\/|iiif\.micr\.io/.test(w.image) && !(w.id in sizes)).slice(0, Math.max(0, 300 - Object.keys(sizes).filter((k) => !k.startsWith("wd-")).length));
for (const w of iiif) {
  const base = w.image.replace(/\/full\/.*$/, "");
  const j = await json(`${base}/info.json`);
  sizes[w.id] = j?.width && j?.height ? [j.width, j.height] : null;
  await new Promise((r) => setTimeout(r, 120));
}
writeFileSync(sizeCache, JSON.stringify(sizes));
const ratio: { id: string; dims: number; img: number }[] = [];
for (const w of works) {
  const s = sizes[w.id];
  if (s) ratio.push({ id: w.id, dims: w.widthCm / w.heightCm, img: s[0] / s[1] });
}
const off = (r: (typeof ratio)[number]) => Math.abs(Math.log(r.img / r.dims));
const within = (t: number) => ratio.filter((r) => off(r) <= Math.log(1 + t)).length;
const flipped = ratio.filter((r) => off(r) > Math.log(1.3) && Math.abs(Math.log(r.img * r.dims)) < Math.log(1.1));
log(`画像の大きさが分かった ${ratio.length} 点（有名な名画 ${ratio.filter((r) => r.id.startsWith("wd-")).length}・美術館 ${ratio.filter((r) => !r.id.startsWith("wd-")).length}）`);
log("");
log(`- 縦横の比の差が 5% 以内：${pct(within(0.05), ratio.length)}・10% 以内：${pct(within(0.1), ratio.length)}・20% より大きい：${ratio.length - within(0.2)} 点`);
log(`- 高さと幅が入れかわっているらしいもの（寸法の比と画像の比が逆数に近い）：${flipped.length} 点 ${flipped.map((r) => r.id).join("、")}`);
writeFileSync(new URL("data/eval-ratio.json", dir), JSON.stringify(ratio.filter((r) => off(r) > Math.log(1.2)).sort((a, b) => off(b) - off(a)), null, 1));
writeFileSync(new URL("data/eval-summary.md", dir), lines.join("\n") + "\n");
