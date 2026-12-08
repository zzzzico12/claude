// 経路探索（ダイクストラ法）。陸は Itiner-e の道、海は手で足した航路。重みは日数
import { landDays, seaDays, PORT_WAIT_DAYS, type Mode } from "./speeds.js";

export interface GraphData {
  nodes: [number, number][];
  /** [点 a, 点 b, km, 勾配, 名前の番号, 旅程表（1 アントニヌス・2 ペウティンガー図）, 確かさ（0 確実・1 推定・2 仮説）, 主要道か] */
  edges: [number, number, number, number, number, number, number, number][];
  /** 区間の線（文字列化した座標） */
  geoms: string[];
  names: string[];
  /** 港：[港の名前, 道の点, 経度, 緯度] */
  ports: Record<string, { node: number; name: string; ja: string; lon: number; lat: number }>;
  /** 航路：[港, 港, km, 経由点] */
  lanes: [string, string, number, ([number, number][])?][];
}

export interface Step {
  kind: "land" | "sea";
  from: number;
  to: number;
  km: number;
  days: number;
  /** 陸：区間の番号。海：航路の番号 */
  edge: number;
}

class Heap {
  private a: [number, number][] = [];
  push(x: [number, number]) {
    const a = this.a;
    a.push(x);
    let i = a.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (a[p][0] <= a[i][0]) break;
      [a[p], a[i]] = [a[i], a[p]];
      i = p;
    }
  }
  pop(): [number, number] | undefined {
    const a = this.a;
    if (!a.length) return;
    const top = a[0],
      last = a.pop()!;
    if (a.length) {
      a[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1,
          r = l + 1;
        let m = i;
        if (l < a.length && a[l][0] < a[m][0]) m = l;
        if (r < a.length && a[r][0] < a[m][0]) m = r;
        if (m === i) break;
        [a[m], a[i]] = [a[i], a[m]];
        i = m;
      }
    }
    return top;
  }
  get size() {
    return this.a.length;
  }
}

/** 隣の点：[隣, 区間の番号（海は -1 - 航路の番号）] */
export function adjacency(g: GraphData, ship: boolean): [number, number][][] {
  const adj: [number, number][][] = g.nodes.map(() => []);
  g.edges.forEach(([a, b], i) => {
    adj[a].push([b, i]);
    adj[b].push([a, i]);
  });
  if (ship)
    g.lanes.forEach(([p, q], i) => {
      const a = g.ports[p]?.node,
        b = g.ports[q]?.node;
      if (a == null || b == null) return;
      adj[a].push([b, -1 - i]);
      adj[b].push([a, -1 - i]);
    });
  return adj;
}

export function route(g: GraphData, adj: [number, number][][], from: number, to: number, mode: Mode): { days: number; km: number; steps: Step[] } | null {
  const n = g.nodes.length;
  const dist = new Float64Array(n).fill(Infinity);
  const prev = new Int32Array(n).fill(-1);
  const prevE = new Int32Array(n).fill(0);
  const cost = (e: number) => {
    if (e >= 0) {
      const [, , km, slope] = g.edges[e];
      return landDays(km, slope, mode);
    }
    return seaDays(g.lanes[-1 - e][2]) + PORT_WAIT_DAYS;
  };
  dist[from] = 0;
  const h = new Heap();
  h.push([0, from]);
  while (h.size) {
    const [d, u] = h.pop()!;
    if (d > dist[u]) continue;
    if (u === to) break;
    for (const [v, e] of adj[u]) {
      const nd = d + cost(e);
      if (nd < dist[v]) {
        dist[v] = nd;
        prev[v] = u;
        prevE[v] = e;
        h.push([nd, v]);
      }
    }
  }
  if (!Number.isFinite(dist[to])) return null;
  const steps: Step[] = [];
  for (let v = to; v !== from; v = prev[v]) {
    const e = prevE[v],
      u = prev[v];
    const km = e >= 0 ? g.edges[e][2] : g.lanes[-1 - e][2];
    steps.push({ kind: e >= 0 ? "land" : "sea", from: u, to: v, km, days: cost(e), edge: e >= 0 ? e : -1 - e });
  }
  steps.reverse();
  return { days: dist[to], km: steps.reduce((s, x) => s + x.km, 0), steps };
}

/** いちばん近い点（その点がつながっている点だけ） */
export function nearestNode(g: GraphData, lon: number, lat: number, ok?: (i: number) => boolean): number {
  let best = -1,
    bd = Infinity;
  const c = Math.cos((lat * Math.PI) / 180);
  for (let i = 0; i < g.nodes.length; i++) {
    if (ok && !ok(i)) continue;
    const [x, y] = g.nodes[i];
    const d = ((x - lon) * c) ** 2 + (y - lat) ** 2;
    if (d < bd) {
      bd = d;
      best = i;
    }
  }
  return best;
}
