// ORBIS（スタンフォード大学の古代ローマの旅のモデル）と日数を比べる（pnpm eval）→ eval/results.json
//
// - ORBIS v2 の区間の表（CC BY 3.0）で、街の組ごとに最短の日数を計算し、このアプリの日数と比べる
// - 2 つの条件：
//   A. 陸だけ（ORBIS の road 区間・徒歩 30 km/日）　↔ このアプリの徒歩・船なし
//   B. 船も使う（ORBIS の road・coastal・overseas・ferry。川は使わない）↔ このアプリの徒歩＋船
// - くらべる相手（基準）：まっすぐの距離 ÷ 30 km（A）。B は、まっすぐの距離 ÷ 30 km と、海を 150 km/日で 1 日待つ、の速いほう
// - 街の組は、両方にある大きな街（言語版の多い順に 30）から、まっすぐで 150〜2,500 km の組を全部
import { readFileSync, writeFileSync } from "node:fs";
import { km } from "../lib/geo.js";
import { adjacency, route, type GraphData } from "../lib/route.js";

const dir = new URL("../", import.meta.url);
const g: GraphData = JSON.parse(readFileSync(new URL("public/data/graph.json", dir), "utf8"));
type T = { id: string; l: string; e: string; j: string; x: number; y: number; n: number; k: number };
const towns: T[] = JSON.parse(readFileSync(new URL("public/data/towns.json", dir), "utf8"));

function csv(path: string) {
  const [h, ...rows] = readFileSync(new URL(path, dir), "utf8").trim().split(/\r?\n/).map((l) => l.split(",").map((x) => x.replace(/^"|"$/g, "")));
  return rows.map((r) => Object.fromEntries(h.map((k, i) => [k, r[i]])));
}
// ORBIS の nodes は x が緯度・y が経度
const onodes = csv("data/src/orbis/orbis_nodes_0514.csv").map((r) => ({ id: r.id, label: r.label, lon: Number(r.y), lat: Number(r.x) }));
const oedges = csv("data/src/orbis/orbis_edges_0514.csv").map((r) => ({ a: r.source, b: r.target, km: Number(r.km), days: Number(r.days), type: r.type }));

// ---------- 街を対応づける：名前が同じで 15 km 以内、なければ 5 km 以内でいちばん近い ----------
const norm = (s: string) => s.normalize("NFKD").replace(/[^a-z]/gi, "").toLowerCase();
const pairs: { t: T; o: (typeof onodes)[number]; d: number }[] = [];
for (const t of towns) {
  const names = new Set([t.l, t.e].filter(Boolean).map(norm));
  let best: (typeof onodes)[number] | null = null,
    bd = Infinity;
  for (const o of onodes) {
    const d = km([t.x, t.y], [o.lon, o.lat]);
    const same = o.label.split(/[\/,]/).some((x) => names.has(norm(x)));
    if ((same && d <= 15) || d <= 5) {
      const score = same ? d - 100 : d;
      if (score < bd) {
        bd = score;
        best = o;
      }
    }
  }
  if (best) pairs.push({ t, o: best, d: km([t.x, t.y], [best.lon, best.lat]) });
}
const seen = new Set<string>();
const matched = pairs.sort((a, b) => b.t.k - a.t.k).filter((p) => !seen.has(p.o.id) && seen.add(p.o.id));
console.error(`ORBIS ${onodes.length} か所のうち、このアプリの街と対応づいた ${matched.length}`);

// ---------- ORBIS の最短日数 ----------
function orbis(from: string, to: string, types: Set<string>) {
  const adj = new Map<string, { v: string; days: number; km: number }[]>();
  for (const e of oedges) {
    if (!types.has(e.type)) continue;
    // 区間の表は向きごと（行きと帰り）にある
    (adj.get(e.a) ?? adj.set(e.a, []).get(e.a)!).push({ v: e.b, days: e.days, km: e.km });
  }
  const dist = new Map<string, [number, number]>([[from, [0, 0]]]);
  const done = new Set<string>();
  for (;;) {
    let u: string | null = null,
      ud = Infinity;
    for (const [k, [d]] of dist) if (!done.has(k) && d < ud) [u, ud] = [k, d];
    if (u === null) return null;
    if (u === to) return { days: ud, km: dist.get(u)![1] };
    done.add(u);
    for (const { v, days, km: k } of adj.get(u) ?? []) {
      const nd = ud + days;
      if (!dist.has(v) || nd < dist.get(v)![0]) dist.set(v, [nd, dist.get(u)![1] + k]);
    }
  }
}
const ROAD = new Set(["road"]);
const SEA = new Set(["road", "coastal", "overseas", "ferry", "slowcoast", "slowover"]);
// ORBIS は川（ローヌ川・ドナウ川など）の船も使う。このアプリは川を使わないので参考に
const RIVER = new Set([...SEA, "upstream", "downstream", "fastup", "fastdown"]);

// ---------- 組を作って比べる ----------
const top = matched.slice(0, 30);
const adjLand = adjacency(g, false),
  adjShip = adjacency(g, true);
type Row = { from: string; to: string; straight: number; orbis: number | null; orbisKm: number | null; ours: number | null; oursKm: number | null; base: number };
const rowsA: Row[] = [],
  rowsB: Row[] = [],
  rowsC: Row[] = [];
for (let i = 0; i < top.length; i++)
  for (let j = i + 1; j < top.length; j++) {
    const a = top[i],
      b = top[j];
    const straight = km([a.t.x, a.t.y], [b.t.x, b.t.y]);
    if (straight < 150 || straight > 2500) continue;
    const oa = orbis(a.o.id, b.o.id, ROAD),
      ob = orbis(a.o.id, b.o.id, SEA),
      oc = orbis(a.o.id, b.o.id, RIVER);
    const ra = route(g, adjLand, a.t.n, b.t.n, "walk"),
      rb = route(g, adjShip, a.t.n, b.t.n, "walk");
    const name = (p: typeof a) => `${p.t.l}`;
    rowsA.push({ from: name(a), to: name(b), straight, orbis: oa?.days ?? null, orbisKm: oa?.km ?? null, ours: ra?.days ?? null, oursKm: ra?.km ?? null, base: straight / 30 });
    rowsB.push({ from: name(a), to: name(b), straight, orbis: ob?.days ?? null, orbisKm: ob?.km ?? null, ours: rb?.days ?? null, oursKm: rb?.km ?? null, base: Math.min(straight / 30, (straight * 1.15) / 150 + 1) });
    rowsC.push({ ...rowsB[rowsB.length - 1], orbis: oc?.days ?? null, orbisKm: oc?.km ?? null });
  }

function stats(rows: Row[]) {
  const ok = rows.filter((r) => r.orbis != null && r.ours != null && r.orbis > 0);
  const err = (x: number, y: number) => Math.abs(x - y) / y;
  const med = (xs: number[]) => {
    const s = [...xs].sort((p, q) => p - q);
    return s.length ? (s[(s.length - 1) >> 1] + s[s.length >> 1]) / 2 : NaN;
  };
  const corr = (xs: number[], ys: number[]) => {
    const mx = xs.reduce((s, x) => s + x, 0) / xs.length,
      my = ys.reduce((s, y) => s + y, 0) / ys.length;
    let sxy = 0,
      sxx = 0,
      syy = 0;
    xs.forEach((x, i) => {
      sxy += (x - mx) * (ys[i] - my);
      sxx += (x - mx) ** 2;
      syy += (ys[i] - my) ** 2;
    });
    return sxy / Math.sqrt(sxx * syy);
  };
  const eo = ok.map((r) => err(r.ours!, r.orbis!)),
    eb = ok.map((r) => err(r.base, r.orbis!));
  return {
    pairs: rows.length,
    compared: ok.length,
    noRouteOurs: rows.filter((r) => r.ours == null).length,
    noRouteOrbis: rows.filter((r) => r.orbis == null).length,
    ours: { medianErr: med(eo), within20: eo.filter((e) => e <= 0.2).length / ok.length, corr: corr(ok.map((r) => r.ours!), ok.map((r) => r.orbis!)), ratio: med(ok.map((r) => r.ours! / r.orbis!)) },
    base: { medianErr: med(eb), within20: eb.filter((e) => e <= 0.2).length / ok.length, corr: corr(ok.map((r) => r.base), ok.map((r) => r.orbis!)), ratio: med(ok.map((r) => r.base / r.orbis!)) },
    kmRatio: med(ok.filter((r) => r.orbisKm && r.oursKm).map((r) => r.oursKm! / r.orbisKm!)),
  };
}
// ORBIS の陸の網は、ガリアなどで川を使う前提で道が途切れ、大回り（リヨン→マルセイユが 1,588 km）になる組がある。
// ORBIS の道のりがまっすぐの 1.6 倍以内の組だけでも比べる
const A = stats(rowsA),
  A2 = stats(rowsA.filter((r) => r.orbisKm != null && r.orbisKm <= 1.6 * r.straight)),
  B = stats(rowsB),
  C = stats(rowsC);
const pct = (x: number) => `${(x * 100).toFixed(0)}%`;
for (const [k, s] of [
  ["A 陸だけ", A],
  ["A' 陸だけ（ORBIS が大回りしない組）", A2],
  ["B 船も", B],
  ["C 船も（ORBIS は川の船も使う）", C],
] as const)
  console.log(
    `${k}：${s.compared} 組（このアプリで道がない ${s.noRouteOurs}・ORBIS で道がない ${s.noRouteOrbis}）\n  このアプリ：誤差の中央値 ${pct(s.ours.medianErr)}・±20% 以内 ${pct(s.ours.within20)}・相関 ${s.ours.corr.toFixed(3)}・ORBIS との比の中央値 ${s.ours.ratio.toFixed(2)}\n  まっすぐ：誤差の中央値 ${pct(s.base.medianErr)}・±20% 以内 ${pct(s.base.within20)}・相関 ${s.base.corr.toFixed(3)}・比 ${s.base.ratio.toFixed(2)}\n  距離の比（このアプリ ÷ ORBIS）の中央値 ${s.kmRatio.toFixed(2)}`,
  );
writeFileSync(new URL("eval/results.json", dir), JSON.stringify({ matched: matched.slice(0, 30).map((p) => ({ town: p.t.l, orbis: p.o.label, km: Math.round(p.d * 10) / 10 })), A, A2, B, C, rowsA, rowsB, rowsC }, null, 1));
