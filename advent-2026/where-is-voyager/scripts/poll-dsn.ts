// DSN Now（https://eyes.nasa.gov/dsn/data/dsn.xml）を10分おきに取って data/dsn/ に保存する（評価用。pnpm dsn）
// 探査機は、アンテナとやりとりしているあいだだけ載るので、何時間か続けて取る
import { mkdirSync, writeFileSync } from "node:fs";

const UA = "advent-2026-where-is-voyager (https://github.com/zzzzico12/claude)";
const HOURS = Number(process.argv[2] ?? 8);
const EVERY_MIN = 10;
mkdirSync("data/dsn", { recursive: true });
for (let i = 0; i < (HOURS * 60) / EVERY_MIN; i++) {
  try {
    const res = await fetch("https://eyes.nasa.gov/dsn/data/dsn.xml", { headers: { "User-Agent": UA } });
    const xml = await res.text();
    const ts = xml.match(/<timestamp>(\d+)<\/timestamp>/)?.[1] ?? String(Date.now());
    writeFileSync(`data/dsn/${ts}.xml`, xml);
    const ours = [...xml.matchAll(/<target name="(VGR1|VGR2|NHPC|HYB2|SPP)"[^>]*rtlt="([^"]+)"/g)].map((m) => `${m[1]} ${m[2]}s`);
    console.log(new Date().toISOString(), ours.join(", ") || "（対象の探査機なし）");
  } catch (err) {
    console.error(err);
  }
  await new Promise((r) => setTimeout(r, EVERY_MIN * 60 * 1000));
}
