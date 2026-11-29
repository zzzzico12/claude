// 便名 → 経路の表を作る（ビルドのたびに。Vercel でも動く）。Virtual Radar Server の standing-data（CC0）を
// GitHub から1回でまとめて取り（約6MB の tar.gz）、routes/ の CSV（約1,600ファイル・63万便）を「便名\t経路」の1行ずつにして
// gzip で lib/routes.tsv.gz（約3MB）に書く。大きいので Git には入れない（.gitignore）
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";

const UA = "advent-calendar-demo/plane-overhead-guide (non-commercial; https://github.com/zzzzico12/claude)";
const TAR = "data/vrs.tar.gz";
const DIR = "data/vrs";

mkdirSync("data", { recursive: true });
if (!existsSync(TAR)) {
  console.log("取得：VRS standing-data（GitHub）");
  const res = await fetch("https://codeload.github.com/vradarserver/standing-data/tar.gz/refs/heads/main", { headers: { "User-Agent": UA } });
  if (!res.ok) throw new Error(`GitHub が HTTP ${res.status}`);
  writeFileSync(TAR, Buffer.from(await res.arrayBuffer()));
}
rmSync(DIR, { recursive: true, force: true });
mkdirSync(DIR, { recursive: true });
execFileSync("tar", ["xzf", TAR, "-C", DIR, "--strip-components=1", "standing-data-main/routes"]);

const lines: string[] = [];
const root = join(DIR, "routes/schema-01");
for (const letter of readdirSync(root)) {
  if (!/^[A-Z0-9]$/.test(letter)) continue;
  for (const f of readdirSync(join(root, letter))) {
    if (!f.endsWith(".csv")) continue;
    const rows = readFileSync(join(root, letter, f), "utf8").replace(/^﻿/, "").split(/\r?\n/).slice(1);
    for (const r of rows) {
      const c = r.split(",");
      if (c.length >= 5 && c[0] && c[4]) lines.push(`${c[0]}\t${c[4]}`);
    }
  }
}
writeFileSync("lib/routes.tsv.gz", gzipSync(lines.join("\n"), { level: 9 }));
console.log(`経路：${lines.length.toLocaleString()} 便 → lib/routes.tsv.gz`);
