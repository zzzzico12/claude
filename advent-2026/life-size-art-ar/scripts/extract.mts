// 美術館の作品の寸法の文章から、絵そのものの高さ・幅を取り出す（pnpm extract）
//
// - data/museum.json（pnpm collect）の寸法の文章を、25 件ずつ Claude に渡し、数字を「文章のままの文字」で抜き出させる（構造化出力）
// - lib/dims.ts でコードが数値にして検算する（文章にそのままあるか・cm と inch が合うか・平らな絵か）
// - 検算が通ったものだけを、画面の一覧（public/data/works.json）に入れる。有名な名画（data/famous.json、Wikidata の数値）も合わせる
// - 抜き出した結果は data/extracted.json に保存して使い回す（--fresh で作り直す）
import { generateObject } from "@advent/ai";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { z } from "zod";
import { check, type Extracted } from "../lib/dims.js";

const dir = new URL("../", import.meta.url);
const museum: { id: string; text: string | null; museum: string; title: string; artist: string | null; date: string | null; image: string; url: string; wikidata?: string; truth: unknown; type: string | null }[] = JSON.parse(
  readFileSync(new URL("data/museum.json", dir), "utf8"),
);
const famous = JSON.parse(readFileSync(new URL("data/famous.json", dir), "utf8"));
const outPath = new URL("data/extracted.json", dir);
const done: Record<string, Extracted> = existsSync(outPath) && !process.argv.includes("--fresh") ? JSON.parse(readFileSync(outPath, "utf8")) : {};

const Pair = z.object({ h: z.string().describe("高さ（文章のままの文字。例：41 5/16、105、46.5）"), w: z.string().describe("幅（文章のままの文字）") });
const Schema = z.object({
  items: z.array(
    z.object({
      id: z.string(),
      part: z.string().describe("選んだ寸法の部分の名前（文章のまま。Image、Overall、sight、drager など。なければ空）"),
      cm: Pair.nullable().describe("その部分の cm の高さ・幅。cm がなければ null"),
      inch: Pair.nullable().describe("その部分の inch の高さ・幅。inch がなければ null"),
      mm: Pair.nullable().describe("その部分の mm の高さ・幅。mm がなければ null"),
      flat: z.boolean().describe("平らな絵（絵画・素描・版画・写真・掛け軸など）の寸法なら true。彫刻・器・家具・本の厚みなどは false"),
    }),
  ),
});

const SYSTEM = `美術館の作品の寸法の文章から、「絵そのもの」の高さと幅を取り出す係です。
- 部分がいくつか書かれているとき（Image / Sheet / Overall with mounting / Framed など）は、絵そのものを選ぶ：
  Image・Painting・Canvas・Panel・sight・Sheet（素描・版画）・drager（オランダ語の支持体）を優先し、Framed・mounting・mount・frame（額・台紙・表装を含む寸法）は選ばない。部分の名前がなければ、最初の寸法
- 数字は計算・換算・丸めをせず、文章に書かれている文字のまま写す（「41 5/16」「46.5」など）
- 「高さ × 幅」の順が基本。height / width / hoogte / breedte と書いてあれば、それに従う。3 つ目（奥行き）は無視
- 同じ部分に cm と inch の両方があれば両方を、片方だけならそれだけを入れる
- 寸法がない・読めないときは、cm・inch・mm をすべて null にする`;

const todo = museum.filter((m) => m.text && !done[m.id]);
console.error(`取り出す：${todo.length} 件（済み ${Object.keys(done).length}）`);
// 25 件ずつの依頼を、6 本同時に出す（1 本ずつだと 1 分に 20 件ほどで、3 時間かかった）
const batches: (typeof todo)[] = [];
for (let k = 0; k < todo.length; k += 25) batches.push(todo.slice(k, k + 25));
let next = 0,
  finished = 0;
async function worker() {
  while (next < batches.length) {
    const batch = batches[next++];
    try {
      const r = await generateObject({
        label: "life-size-art-ar/extract",
        system: SYSTEM,
        prompt: JSON.stringify(batch.map((m) => ({ id: m.id, text: m.text }))),
        schema: Schema,
        maxTokens: 8000,
      });
      for (const it of r.items) if (batch.some((b) => b.id === it.id)) done[it.id] = it as Extracted;
    } catch (e) {
      console.error(`  失敗（あとでやり直す）：${e instanceof Error ? e.message : e}`);
    }
    writeFileSync(outPath, JSON.stringify(done, null, 0));
    console.error(`  ${++finished} / ${batches.length} 回`);
  }
}
await Promise.all(Array.from({ length: 6 }, worker));

// ---------- 画面の一覧 ----------
const MUSEUM_JA: Record<string, string> = { aic: "シカゴ美術館", met: "メトロポリタン美術館", cma: "クリーブランド美術館", rijks: "アムステルダム国立美術館" };
const works: unknown[] = famous.map((f: Record<string, unknown>) => ({
  id: f.id,
  title: f.title,
  titleEn: f.titleEn,
  artist: f.artist,
  date: f.date,
  museum: f.museum,
  image: f.image,
  url: f.url,
  credit: f.commons,
  heightCm: f.heightCm,
  widthCm: f.widthCm,
  dimsFrom: "Wikidata",
  swapped: f.swapped ?? false,
  famous: true,
}));
let ok = 0,
  ng = 0;
for (const m of museum) {
  const x = done[m.id];
  if (!x || !m.text) continue;
  const c = check(x, m.text);
  if (!c?.ok) {
    ng++;
    continue;
  }
  ok++;
  // 画像は大きめのものに（IIIF は幅 1686 画素まで）
  const image = m.image.replace("/full/400,/", "/full/1686,/").replace("/web-large/", "/web-large/");
  works.push({
    id: m.id,
    title: m.title,
    artist: m.artist,
    date: m.date,
    museum: MUSEUM_JA[m.museum],
    image,
    url: m.url,
    heightCm: c.heightCm,
    widthCm: c.widthCm,
    dimsText: m.text,
    dimsPart: x.part,
    dimsFrom: "museum-ai",
  });
}
mkdirSync(new URL("public/data/", dir), { recursive: true });
writeFileSync(new URL("public/data/works.json", dir), JSON.stringify(works));
console.error(`画面の一覧：${works.length} 点（有名な名画 ${famous.length}・美術館 ${ok}。検算で外した ${ng}）`);
