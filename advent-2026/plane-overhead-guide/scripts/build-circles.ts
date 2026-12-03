// 地球儀全体の位置を adsb.lol から集めるときの「聞く円」を決める（pnpm circles → lib/circles.gen.ts）
// adsb.lol は1回で半径 250 海里（約 460 km）の円の中しか取れないので、飛行機の多いところに円を並べる
// 飛行機の多さは、経路のデータ（VRS standing-data、CC0。63万便）から見積もる：各便の区間の大円の上に 200 km おきに点を置き、
// 点がいちばん多く入る円から順に選ぶ（取り切れなかった点で数え直す）。円は少し重ねる（半径 440 km で数える）
import { readFileSync, writeFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { AIRPORTS } from "../lib/tables.gen.js";

/** 1回の更新で聞く円の数（adsb.lol のキーなしの上限 500回/日 ÷ 8回/日（3時間ごと）から余裕を引いた数） */
const N = 56;
const COVER_KM = 440;
const STEP_KM = 200;
const R = 6371;
const rad = (d: number) => (d * Math.PI) / 180;

function dist(a: [number, number], b: [number, number]) {
  const [la1, lo1, la2, lo2] = [rad(a[0]), rad(a[1]), rad(b[0]), rad(b[1])];
  return 2 * R * Math.asin(Math.sqrt(Math.sin((la2 - la1) / 2) ** 2 + Math.cos(la1) * Math.cos(la2) * Math.sin((lo2 - lo1) / 2) ** 2));
}

/** 大円の上の点（f：0〜1） */
function along(a: [number, number], b: [number, number], f: number): [number, number] {
  const [la1, lo1, la2, lo2] = [rad(a[0]), rad(a[1]), rad(b[0]), rad(b[1])];
  const d = dist(a, b) / R;
  if (d < 1e-6) return a;
  const A = Math.sin((1 - f) * d) / Math.sin(d),
    B = Math.sin(f * d) / Math.sin(d);
  const x = A * Math.cos(la1) * Math.cos(lo1) + B * Math.cos(la2) * Math.cos(lo2);
  const y = A * Math.cos(la1) * Math.sin(lo1) + B * Math.cos(la2) * Math.sin(lo2);
  const z = A * Math.sin(la1) + B * Math.sin(la2);
  return [(Math.atan2(z, Math.hypot(x, y)) * 180) / Math.PI, (Math.atan2(y, x) * 180) / Math.PI];
}

// 1. 交通の点：便の区間ごとに、大円の上に STEP_KM おきの点。同じ点は 0.5° の格子でまとめて数える
const cells = new Map<string, number>();
const text = gunzipSync(readFileSync("lib/routes.tsv.gz")).toString("utf8");
let legs = 0;
for (const line of text.split("\n")) {
  const aps = line.split("\t")[1]?.split("-") ?? [];
  for (let i = 0; i < aps.length - 1; i++) {
    const a = AIRPORTS[aps[i]],
      b = AIRPORTS[aps[i + 1]];
    if (!a || !b) continue;
    legs++;
    const n = Math.max(1, Math.round(dist([a.lat, a.lon], [b.lat, b.lon]) / STEP_KM));
    for (let k = 0; k <= n; k++) {
      const [la, lo] = along([a.lat, a.lon], [b.lat, b.lon], k / n);
      const key = `${Math.round(la * 2) / 2},${Math.round(lo * 2) / 2}`;
      cells.set(key, (cells.get(key) ?? 0) + 1 / (n + 1));
    }
  }
}
const pts = [...cells].map(([k, w]) => ({ ll: k.split(",").map(Number) as [number, number], w }));
const total = pts.reduce((s, p) => s + p.w, 0);
console.log(`区間 ${legs.toLocaleString()}、点の格子 ${pts.length.toLocaleString()}`);

// 2. 円の中心の候補：1.5° の格子
const cand: [number, number][] = [];
for (let la = -75; la <= 80; la += 1.5) for (let lo = -180; lo < 180; lo += 1.5 / Math.max(0.25, Math.cos(rad(la)))) cand.push([Math.round(la * 10) / 10, Math.round(lo * 10) / 10]);

// 3. 候補ごとに、円に入る点を先に数えておく（点を 3° の格子に分けて、近くの格子だけ見る）
const bins = new Map<string, number[]>();
const bin = (la: number, lo: number) => `${Math.floor(la / 3)},${Math.floor(lo / 3)}`;
pts.forEach((p, i) => {
  const k = bin(p.ll[0], p.ll[1]);
  (bins.get(k) ?? bins.set(k, []).get(k)!).push(i);
});
const inside: Int32Array[] = cand.map((c) => {
  const out: number[] = [];
  const dLon = Math.min(180, 5 / Math.max(0.1, Math.cos(rad(c[0]))));
  for (let la = Math.floor((c[0] - 5) / 3); la <= Math.floor((c[0] + 5) / 3); la++)
    for (let lo = Math.floor((c[1] - dLon) / 3); lo <= Math.floor((c[1] + dLon) / 3); lo++) {
      const wrap = ((((lo * 3 + 180) % 360) + 360) % 360) - 180;
      for (const i of bins.get(`${la},${Math.floor(wrap / 3)}`) ?? []) if (dist(pts[i].ll, c) <= COVER_KM) out.push(i);
    }
  return Int32Array.from(new Set(out));
});
console.log("候補ごとの点を数えた");

// 4. 点がいちばん多く入る円から順に選ぶ（取った点は数えない）
const left = pts.map((p) => p.w);
const chosen: { lat: number; lon: number; share: number }[] = [];
let covered = 0;
for (let k = 0; k < N; k++) {
  let best = -1,
    bestW = 0;
  for (let c = 0; c < cand.length; c++) {
    let w = 0;
    for (const i of inside[c]) w += left[i];
    if (w > bestW) [best, bestW] = [c, w];
  }
  if (best < 0) break;
  for (const i of inside[best]) left[i] = 0;
  covered += bestW;
  chosen.push({ lat: cand[best][0], lon: cand[best][1], share: Math.round((bestW / total) * 1000) / 1000 });
  if ((k + 1) % 8 === 0) console.log(`${k + 1} 個で ${Math.round((covered / total) * 100)}%`);
}
console.log(`${chosen.length} 個の円で、交通の点の ${Math.round((covered / total) * 100)}% を取れる見込み`);

writeFileSync(
  "lib/circles.gen.ts",
  `// pnpm circles（scripts/build-circles.ts）で作った。地球儀全体の位置を adsb.lol から集めるときに聞く円（半径 250 海里）の中心\n` +
    `// share：経路のデータから見積もった、その円で新しく取れる交通の割合。合計 ${Math.round((covered / total) * 100)}%\n` +
    `export const CIRCLES: { lat: number; lon: number; share: number }[] = ${JSON.stringify(chosen)};\n`,
);
