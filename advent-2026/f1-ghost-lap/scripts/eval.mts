// 評価：AI が指摘した区間のタイム差・ブレーキ位置の差を、テレメトリから計算した値と照合する
// あわせて、距離のそろえ方の確かさ（速度の積分で出した距離と、位置を射影した距離のずれ）をまとめる
//
// 使い方：pnpm eval [--no-ai]
// 結果は標準出力（Markdown）と data/eval.json
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { compare, sections, type Session, type SessionSummary } from "../lib/compare.js";
import { explain } from "../lib/explain.js";
import type { Race } from "../lib/race.js";

const dir = new URL("../public/data/", import.meta.url);
const index: SessionSummary[] = JSON.parse(readFileSync(new URL("index.json", dir), "utf8"));
const sessions: Session[] = index.map((s) => JSON.parse(readFileSync(new URL(`${s.id}.json`, dir), "utf8")));
const noAi = process.argv.includes("--no-ai");

// ---- 1. 距離のそろえ方 ----
console.log("## 距離のそろえ方\n");
console.log("| 予選 | 人数 | 長さの伸び縮み（中央値） | 位置とのずれ 中央値（m） | 位置とのずれ 95%（m） | 位置の Hz | 車の Hz |");
console.log("| --- | --- | --- | --- | --- | --- | --- |");
const med = (a: number[]) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];
const diagAll: Record<string, number>[] = [];
for (const s of sessions) {
  const d = s.drivers.map((x) => (x as unknown as { diag: Record<string, number> }).diag);
  diagAll.push(...d);
  console.log(
    `| ${s.title} | ${d.length} | ${med(d.map((x) => x.scale)).toFixed(4)} | ${med(d.map((x) => x.posErrMedian)).toFixed(1)} | ${med(d.map((x) => x.posErrP95)).toFixed(1)} | ${med(d.map((x) => x.locHz)).toFixed(2)} | ${med(d.map((x) => x.carHz)).toFixed(2)} |`,
  );
}
console.log(
  `| 全体 | ${diagAll.length} | ${med(diagAll.map((x) => x.scale)).toFixed(4)} | ${med(diagAll.map((x) => x.posErrMedian)).toFixed(1)} | ${med(diagAll.map((x) => x.posErrP95)).toFixed(1)} | | |\n`,
);

// ブレーキ位置の不確かさ（前後の点の間隔の半分）
const unc = sessions.flatMap((s) => s.drivers.flatMap((d) => d.brakes.map((b) => b[1])));
console.log(`ブレーキの踏み始めの不確かさ（±m）：中央値 ${med(unc).toFixed(1)}・最大 ${Math.max(...unc).toFixed(1)}（${unc.length} 回）\n`);

// 区間の差の合計 = 周回タイムの差（作り方から一致するはず）
let maxSumErr = 0;
for (const s of sessions)
  for (let i = 1; i < Math.min(6, s.drivers.length); i++) {
    const d = compare(s, s.drivers[0], s.drivers[i]);
    const sum = d.reduce((x, y) => x + y.dt, 0);
    maxSumErr = Math.max(maxSumErr, Math.abs(sum - (s.drivers[i].lap - s.drivers[0].lap)));
  }
console.log(`区間の差の合計と公式の周回タイム差のずれ：最大 ${(maxSumErr * 1000).toFixed(2)} ミリ秒\n`);

// タイム差の曲線の「往復の量」（全変動 − 最後の差）。本当の差は少しずつたまるので、小さいほど位置合わせのぶれが少ない
const rough: number[] = [];
for (const s of sessions)
  for (let i = 1; i < Math.min(6, s.drivers.length); i++) {
    const A = s.drivers[0],
      B = s.drivers[i];
    const dt = A.t.map((ta, k) => B.t[k] - ta);
    let tv = 0;
    for (let k = 1; k < dt.length; k++) tv += Math.abs(dt[k] - dt[k - 1]);
    rough.push(tv - Math.abs(dt[dt.length - 1]));
  }
console.log(`タイム差の曲線の往復の量（P1 と P2〜P6、${rough.length} 組）：中央値 ${med(rough).toFixed(3)} 秒・最大 ${Math.max(...rough).toFixed(3)} 秒\n`);

// ---- 決勝：周を終えた時刻から出した差を、公式の結果と比べる ----
// 公式の結果（session_result）の「1 位との差」と、最終周を終えた時刻の差を、同じ周回で完走した人どうしで比べる
console.log("## 決勝の差と公式の結果\n");
console.log("| 決勝 | 周 | 比べた人数 | ずれ 中央値（秒） | ずれ 最大（秒） | 0.5 秒より大きくずれた人 | 最後の周の順位が公式と違う人 | 周を終えた時刻の欠け |");
console.log("| --- | --- | --- | --- | --- | --- | --- | --- |");
const raceRows: { id: string; errs: number[]; big: string[] }[] = [];
for (const s of index) {
  let race: Race;
  try {
    race = JSON.parse(readFileSync(new URL(`${s.id}-race.json`, dir), "utf8"));
  } catch {
    continue;
  }
  const L = race.drivers[0];
  const errs: number[] = [];
  const big: string[] = [];
  let posDiff = 0;
  for (const d of race.drivers) {
    // 1 位と同じ周（最終周）を終えた時刻どうしで比べる。OpenF1 に最終周の記録がない人（2023 イタリアの BOT など）は外す
    const last = d.end.length === L.end.length ? d.end[d.end.length - 1] : null;
    if (d !== L && d.status === "完走" && d.laps === L.laps && d.gapToLeader != null && last != null && L.end[L.end.length - 1] != null) {
      const e = Math.abs(last - L.end[L.end.length - 1]! - d.gapToLeader);
      errs.push(e);
      if (e > 0.5) big.push(`${d.code} ${e.toFixed(1)} 秒`);
    }
    const p = d.pos[d.pos.length - 1];
    if (d.status === "完走" && d.finish != null && p != null && p !== d.finish) posDiff++;
  }
  const missing = race.drivers.reduce((x, d) => x + d.end.filter((v) => v == null).length, 0);
  raceRows.push({ id: race.id, errs, big });
  console.log(`| ${race.title} | ${race.laps} | ${errs.length} | ${med(errs).toFixed(3)} | ${Math.max(...errs).toFixed(3)} | ${big.join("、") || "なし"} | ${posDiff} | ${missing} |`);
}
const allErr = raceRows.flatMap((r) => r.errs);
console.log(`\n全体：${allErr.length} 人・ずれの中央値 ${med(allErr).toFixed(3)} 秒・0.5 秒以下 ${allErr.filter((e) => e <= 0.5).length} 人\n`);

if (noAi) process.exit(0);

// ---- 2. AI の解説の照合 ----
// 文章の「0.05秒」「20 m」を抜き出し、その項目の区間の値と比べる
const secNum = (text: string, unit: "秒" | "m") => {
  const re = unit === "秒" ? /(\d+(?:\.\d+)?)\s*秒/g : /(\d+(?:\.\d+)?)\s*(?:m|メートル)(?![a-z])/g;
  return [...text.matchAll(re)].map((m) => ({ raw: m[1], value: Number(m[1]), half: m[1].includes(".") ? 0.5 * 10 ** -m[1].split(".")[1].length : 0.5 }));
};

interface Row {
  session: string;
  a: string;
  b: string;
  points: number;
  dropped: number;
  gainerOk: number;
  timeClaims: number;
  timeOk: number;
  timeOther: number;
  brakeClaims: number;
  brakeOk: number;
  brakeUnsure: number;
  texts: { label: string; text: string; computed: number; ok: boolean }[];
}
const rows: Row[] = [];
const pairs: [number, number][] = [
  [0, 1],
  [0, 2],
];
// AI を呼ぶのは有名な予選（★）だけ（全部の予選だと 180 回以上呼ぶことになる）
for (const s of sessions.filter((_, i) => index[i].featured)) {
  const secs = sections(s);
  for (const [ia, ib] of pairs) {
    const A = s.drivers[ia],
      B = s.drivers[ib];
    const diffs = compare(s, A, B);
    const r = await explain(s, A, B);
    const row: Row = { session: s.title, a: A.code, b: B.code, points: r.points.length, dropped: r.dropped.length, gainerOk: 0, timeClaims: 0, timeOk: 0, timeOther: 0, brakeClaims: 0, brakeOk: 0, brakeUnsure: 0, texts: [] };
    for (const p of r.points) {
      const i = secs.findIndex((x) => x.turns.includes(p.corner));
      if (i < 0) continue;
      const d = diffs[i];
      const faster = Math.abs(d.dt) < 0.005 ? null : d.dt > 0 ? A.code : B.code;
      if (p.gainer === faster) row.gainerOk++;
      // 秒：この区間の稼いだ秒・区間の終わりの差・周回の差のどれか
      for (const n of secNum(p.text, "秒")) {
        row.timeClaims++;
        // AI に渡したのは小数 3 桁に丸めた値なので、それと比べる（0.115 → 「0.12秒」は正しい丸め）
        const near = (v: number) => Math.abs(n.value - Math.round(Math.abs(v) * 1000) / 1000) <= n.half + 1e-9;
        if (near(d.dt)) row.timeOk++;
        else if (near(d.gapAfter) || near(B.lap - A.lap)) row.timeOther++;
        row.texts.push({ label: d.section.label, text: p.text, computed: Math.round(Math.abs(d.dt) * 1000) / 1000, ok: near(d.dt) || near(d.gapAfter) || near(B.lap - A.lap) });
      }
      for (const n of secNum(p.text, "m")) {
        row.brakeClaims++;
        if (d.brakeLater != null && Math.abs(n.value - Math.abs(d.brakeLater)) <= n.half + 0.5) {
          row.brakeOk++;
          if (!d.brakeSure) row.brakeUnsure++;
        }
      }
    }
    rows.push(row);
    console.error(`${s.title} ${A.code} vs ${B.code}: ${row.points} 項目、秒 ${row.timeOk}+${row.timeOther}/${row.timeClaims}、m ${row.brakeOk}/${row.brakeClaims}`);
  }
}
mkdirSync(new URL("../data/", import.meta.url), { recursive: true });
writeFileSync(new URL("../data/eval.json", import.meta.url), JSON.stringify(rows, null, 1));

console.log("## AI の解説の照合\n");
console.log("| 予選 | 組 | 項目 | 外した項目 | 速かった人が正しい | 秒：区間の差と一致 | 秒：終わりの差・周回の差と一致 | 秒：合わない | m：ブレーキ差と一致 | m：合わない |");
console.log("| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |");
const sum = (k: keyof Row) => rows.reduce((x, r) => x + (r[k] as number), 0);
for (const r of rows)
  console.log(
    `| ${r.session} | ${r.a} vs ${r.b} | ${r.points} | ${r.dropped} | ${r.gainerOk}/${r.points} | ${r.timeOk}/${r.timeClaims} | ${r.timeOther} | ${r.timeClaims - r.timeOk - r.timeOther} | ${r.brakeOk}/${r.brakeClaims} | ${r.brakeClaims - r.brakeOk} |`,
  );
console.log(
  `| 合計 | ${rows.length} 組 | ${sum("points")} | ${sum("dropped")} | ${sum("gainerOk")}/${sum("points")} | ${sum("timeOk")}/${sum("timeClaims")} | ${sum("timeOther")} | ${sum("timeClaims") - sum("timeOk") - sum("timeOther")} | ${sum("brakeOk")}/${sum("brakeClaims")} | ${sum("brakeClaims") - sum("brakeOk")} |`,
);
console.log(`\n誤差の範囲のブレーキ差を書いてしまった数：${sum("brakeUnsure")}`);
