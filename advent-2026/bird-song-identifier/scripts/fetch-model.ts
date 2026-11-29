// BirdNET+ V3.0 のモデル（ONNX・FP16・軽量版 72MB）とラベルを Zenodo から取り、画面から読めるように public/model/ に置く（ビルドのたびに。Vercel でも動く）
// - 72MB あるので Git には入れない（.gitignore）。一度取ったら data/ に残して使い回す
// - ラベル（8MB の CSV）は、使う列（学名・英名・和名・分類群）だけの JSON にする
// 出典：BirdNET+ V3.0 model files（https://zenodo.org/records/24362980）、Apache 2.0 と許される使い方の決まり
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";

const UA = "advent-calendar-demo/bird-song-identifier (non-commercial; https://github.com/zzzzico12/claude)";
const BASE = "https://zenodo.org/records/24362980/files";
const FILES: [string, string][] = [
  ["BirdNET+_V3.0_Global_12K_FP16_pruned.onnx", "data/model_fp16_pruned.onnx"],
  ["BirdNET+_V3.0_Global_12K_Labels.csv", "data/labels.csv"],
  ["MODEL_LICENSE.txt", "data/MODEL_LICENSE.txt"],
  ["ACCEPTABLE_USE.txt", "data/ACCEPTABLE_USE.txt"],
];

mkdirSync("data", { recursive: true });
mkdirSync("public/model", { recursive: true });
for (const [name, path] of FILES) {
  if (existsSync(path)) continue;
  console.log(`取得：${name}`);
  const res = await fetch(`${BASE}/${encodeURIComponent(name)}?download=1`, { headers: { "User-Agent": UA } });
  if (!res.ok) throw new Error(`Zenodo が HTTP ${res.status}（${name}）`);
  writeFileSync(path, Buffer.from(await res.arrayBuffer()));
}
copyFileSync("data/model_fp16_pruned.onnx", "public/model/birdnet.onnx");
copyFileSync("data/MODEL_LICENSE.txt", "public/model/MODEL_LICENSE.txt");
copyFileSync("data/ACCEPTABLE_USE.txt", "public/model/ACCEPTABLE_USE.txt");

/** CSV の1行（"..." の中の , を考える） */
function splitCsv(line: string): string[] {
  const out: string[] = [];
  let cur = "",
    q = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (q && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else q = !q;
    } else if (ch === "," && !q) {
      out.push(cur);
      cur = "";
    } else cur += ch;
  }
  out.push(cur);
  return out;
}
const lines = readFileSync("data/labels.csv", "utf8").replace(/^﻿/, "").split(/\r?\n/).filter(Boolean);
const head = splitCsv(lines[0]);
const col = (n: string) => head.indexOf(n);
const [sci, en, ja, group] = [col("scientific_name"), col("common_name_en"), col("common_name_ja"), col("taxon_group")];
// [学名, 英名, 和名, 分類群]。モデルの出力の順番（ix）どおり
const labels = lines.slice(1).map((l) => {
  const c = splitCsv(l);
  return [c[sci], c[en] || c[col("common_name")], c[ja] || "", c[group]];
});
writeFileSync("public/model/labels.json", JSON.stringify(labels));
console.log(`ラベル：${labels.length} 種（和名あり ${labels.filter((l) => l[2]).length}、鳥 ${labels.filter((l) => l[3] === "Aves").length}）`);

