// 画面用の地図の一覧（public/data/maps.json）を作る（pnpm build-data）
//
// - data/maps.json（scripts/collect.py）から、NYPL がパブリックドメインとしている地図帳の 1 枚だけを使う
// - 発行年は lib/year.ts
// - 画面で Allmaps に渡す位置合わせ（GeoreferencedMap）は、Allmaps の API の応答（data/cache）をそのまま使う
import { readdirSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { fitAffine, applyAffine, residuals } from "../lib/geo.js";
import { sheetYear } from "../lib/year.js";

const dir = new URL("../", import.meta.url);
type Row = {
  id: string;
  annotation: string;
  uuid: string;
  title: string;
  volume: string;
  collection: string[];
  publisher: string[];
  dates: string[];
  publicDomain: boolean;
  gcps: { px: [number, number]; geo: [number, number] }[];
  mask: [number, number][];
};
const rows: Row[] = JSON.parse(readFileSync(new URL("data/maps.json", dir), "utf8"));

// Allmaps の応答（配列）から、地図の id → GeoreferencedMap
const raw = new Map<string, Record<string, unknown>>();
for (const f of readdirSync(new URL("data/cache/", dir))) {
  const d = JSON.parse(readFileSync(new URL(`data/cache/${f}`, dir), "utf8"));
  if (Array.isArray(d)) for (const m of d) raw.set(m.id, m);
}

const out: unknown[] = [];
let noYear = 0,
  notPd = 0,
  broken = 0,
  crossing = 0;

/** 外形（マスク）の線どうしが交差しているか。交差していると Allmaps が三角形に分けられず、画面に出ない */
function selfIntersects(ring: [number, number][]): boolean {
  const pts = ring.length > 1 && ring[0][0] === ring.at(-1)![0] && ring[0][1] === ring.at(-1)![1] ? ring.slice(0, -1) : ring;
  const n = pts.length;
  const cross = (a: number[], b: number[], c: number[]) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  for (let i = 0; i < n; i++)
    for (let j = i + 1; j < n; j++) {
      // となりあう辺（端を共有する）は除く
      if (j === i + 1 || (i === 0 && j === n - 1)) continue;
      const [a, b, c, d] = [pts[i], pts[(i + 1) % n], pts[j], pts[(j + 1) % n]];
      const d1 = cross(c, d, a),
        d2 = cross(c, d, b),
        d3 = cross(a, b, c),
        d4 = cross(a, b, d);
      if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return true;
    }
  return false;
}
for (const r of rows) {
  if (!r.publicDomain) {
    notPd++;
    continue;
  }
  const y = sheetYear(r);
  if (y == null) {
    noYear++;
    continue;
  }
  const m = raw.get(r.annotation);
  if (!m) continue;
  if (selfIntersects(r.mask)) {
    crossing++;
    continue;
  }
  // 位置合わせが壊れている地図（基準点に当てはめても 30 m 以上ずれる点がある）は出さない
  if (Math.max(...residuals(r.gcps)) > 30) {
    broken++;
    continue;
  }
  // 画像の外形（マスク）を地図の座標にして、範囲（bbox）を出す
  const t = fitAffine(r.gcps);
  if (!t) continue;
  const ring = r.mask.map((p) => applyAffine(t, p));
  const lons = ring.map((p) => p[0]),
    lats = ring.map((p) => p[1]);
  // Allmaps に渡すのに要るものだけ（画面の読み込みを軽く）。座標は 1e-6 度（約 10 cm）、画素は整数に丸める
  const g = m as { id: string; resource: { id: string; type: string; width: number; height: number }; gcps: { resource: number[]; geo: number[] }[]; resourceMask: number[][]; transformation?: unknown };
  const map = {
    "@context": "https://schemas.allmaps.org/map/2/context.json",
    type: "GeoreferencedMap",
    id: g.id,
    resource: { id: g.resource.id, type: g.resource.type, width: g.resource.width, height: g.resource.height },
    gcps: g.gcps.map((p) => ({ resource: p.resource.map(Math.round), geo: p.geo.map((v) => Math.round(v * 1e6) / 1e6) })),
    resourceMask: g.resourceMask.map((p) => p.map(Math.round)),
    ...(g.transformation ? { transformation: g.transformation } : {}),
  };
  out.push({
    id: r.id,
    year: y,
    title: r.title,
    volume: r.volume,
    publisher: (r.publisher[0] ?? "").replace(/\s*\((Publisher|Cartographer)\)\s*/g, "").trim(),
    item: `https://digitalcollections.nypl.org/items/${r.uuid}`,
    bbox: [Math.min(...lons), Math.min(...lats), Math.max(...lons), Math.max(...lats)].map((v) => Math.round(v * 1e6) / 1e6),
    map,
  });
}
mkdirSync(new URL("public/data/", dir), { recursive: true });
writeFileSync(new URL("public/data/maps.json", dir), JSON.stringify(out));
const years = new Map<number, number>();
for (const o of out as { year: number }[]) years.set(o.year, (years.get(o.year) ?? 0) + 1);
console.error(`画面の地図：${out.length} 枚（パブリックドメインでない ${notPd}・年が分からない ${noYear}・位置合わせが壊れている ${broken}・外形の線が交差している ${crossing}）`);
console.error([...years].sort((a, b) => a[0] - b[0]).map(([y, n]) => `${y}:${n}`).join(" "));
