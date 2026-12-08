// Itiner-e の道路網をグラフにする（pnpm graph）→ data/graph.json（画面用の public/data/graph.json は towns.mts のあとで作る）
//
// - 区間（MultiLineString）ごとに、座標を世界メルカトルから緯度経度に直し、つながった 1 本の線にする（部分が分かれていれば部分ごとに区間）
// - 両端を点にする。100 m 以内の端は同じ点にまとめる
// - 行き止まりの端が、ほかの点の 1 km 以内にあれば短い道でつなぐ（データの端がわずかに離れているため）
// - 長さは緯度経度から測り直す。画面用に線を間引く（約 100 m）
import { readFileSync, writeFileSync } from "node:fs";
import { encode, fromMercator3395, km, lineKm, simplify } from "../lib/geo.js";

const dir = new URL("../", import.meta.url);
type P = Record<string, unknown> & { Name: string | null; Type: string; Segment_s: string; Avg_Slope: number | null; Itinerary: string | null };
const gj: { features: { properties: P; geometry: { type: string; coordinates: number[][][] | number[][] } }[] } = JSON.parse(readFileSync(new URL("data/src/roads.geojson", dir), "utf8"));

// ---------- 点 ----------
const nodes: [number, number][] = [];
const grid = new Map<string, number[]>();
const cell = (p: [number, number]) => `${Math.floor(p[0] / 0.01)},${Math.floor(p[1] / 0.01)}`;
function nodeAt(p: [number, number], tolKm = 0.1): number {
  const [cx, cy] = cell(p).split(",").map(Number);
  let best = -1,
    bd = tolKm;
  for (let dx = -1; dx <= 1; dx++)
    for (let dy = -1; dy <= 1; dy++)
      for (const i of grid.get(`${cx + dx},${cy + dy}`) ?? []) {
        const d = km(p, nodes[i]);
        if (d <= bd) {
          bd = d;
          best = i;
        }
      }
  if (best >= 0) return best;
  nodes.push(p);
  const k = cell(p);
  grid.set(k, [...(grid.get(k) ?? []), nodes.length - 1]);
  return nodes.length - 1;
}

// ---------- 区間 ----------
const names: string[] = [];
const nameIdx = new Map<string, number>();
const nameOf = (n: string | null) => {
  if (!n) return -1;
  if (!nameIdx.has(n)) {
    nameIdx.set(n, names.length);
    names.push(n);
  }
  return nameIdx.get(n)!;
};
const ITIN = (s: string | null) => (!s ? 0 : (/Antonin/.test(s) ? 1 : 0) | (/Peutinger/.test(s) ? 2 : 0) | (/Burdigal|Bordeaux/i.test(s) ? 4 : 0));
const CERT: Record<string, number> = { Certain: 0, Conjectured: 1, Hypothetical: 2 };
type Edge = { a: number; b: number; km: number; main: 0 | 1; cert: number; slope: number; name: number; itin: number; geom: string };
const edges: Edge[] = [];
for (const f of gj.features) {
  const g = f.geometry;
  const parts = (g.type === "MultiLineString" ? g.coordinates : [g.coordinates]) as number[][][];
  for (const part of parts) {
    if (part.length < 2) continue;
    const pts = part.map((c) => fromMercator3395(c[0], c[1]));
    const a = nodeAt(pts[0]),
      b = nodeAt(pts[pts.length - 1]);
    if (a === b) continue;
    const p = f.properties;
    edges.push({
      a,
      b,
      km: Math.round(lineKm(pts) * 100) / 100,
      main: p.Type === "Main Road" ? 1 : 0,
      cert: CERT[p.Segment_s] ?? 1,
      slope: Math.round((p.Avg_Slope ?? 0) * 10) / 10,
      name: nameOf(p.Name),
      itin: ITIN(p.Itinerary),
      geom: encode(simplify(pts, 0.001)),
    });
  }
}

// ---------- 行き止まりをつなぐ ----------
const deg = new Array(nodes.length).fill(0);
for (const e of edges) {
  deg[e.a]++;
  deg[e.b]++;
}
let joined = 0;
for (let i = 0; i < nodes.length; i++) {
  if (deg[i] !== 1) continue;
  const [cx, cy] = cell(nodes[i]).split(",").map(Number);
  let best = -1,
    bd = 1.0;
  for (let dx = -1; dx <= 1; dx++)
    for (let dy = -1; dy <= 1; dy++)
      for (const j of grid.get(`${cx + dx},${cy + dy}`) ?? []) {
        if (j === i) continue;
        const d = km(nodes[i], nodes[j]);
        if (d < bd && !edges.some((e) => (e.a === i && e.b === j) || (e.a === j && e.b === i))) {
          bd = d;
          best = j;
        }
      }
  if (best >= 0) {
    edges.push({ a: i, b: best, km: Math.round(bd * 100) / 100, main: 0, cert: 2, slope: 0, name: -1, itin: 0, geom: encode([nodes[i], nodes[best]]) });
    deg[i]++;
    deg[best]++;
    joined++;
  }
}

// ---------- つながり ----------
const adj: number[][] = nodes.map(() => []);
for (const e of edges) {
  adj[e.a].push(e.b);
  adj[e.b].push(e.a);
}
const comp = new Int32Array(nodes.length).fill(-1);
const sizes: number[] = [];
for (let i = 0; i < nodes.length; i++) {
  if (comp[i] >= 0) continue;
  const id = sizes.length;
  let n = 0;
  const st = [i];
  comp[i] = id;
  while (st.length) {
    const u = st.pop()!;
    n++;
    for (const v of adj[u])
      if (comp[v] < 0) {
        comp[v] = id;
        st.push(v);
      }
  }
  sizes.push(n);
}
const order = sizes.map((n, i) => [n, i]).sort((a, b) => b[0] - a[0]);
const totalKm = edges.reduce((s, e) => s + e.km, 0);
console.error(`点 ${nodes.length}・区間 ${edges.length}（行き止まりをつないだ ${joined}）・道の長さ ${Math.round(totalKm).toLocaleString()} km`);
console.error(`かたまり ${sizes.length}。大きい順：${order.slice(0, 8).map(([n]) => n).join("・")}（いちばん大きいかたまりに点の ${((100 * order[0][0]) / nodes.length).toFixed(1)}%）`);
writeFileSync(
  new URL("data/graph.json", dir),
  JSON.stringify({ nodes: nodes.map(([x, y]) => [Math.round(x * 1e5) / 1e5, Math.round(y * 1e5) / 1e5]), edges, names, comp: Array.from(comp) }),
);
