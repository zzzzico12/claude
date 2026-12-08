// 検索できる街を選び、画面用のデータを作る（pnpm towns）→ data/towns.json・public/data/graph.json
//
// 街：Pleiades の集落・宿場・港・砦のうち、ローマの時代にあり、道路の点から 5 km 以内にあるもの。次のどれか
//   - Wikidata（P1584 で Pleiades とつながる）の言語版が 8 以上（大きな街）
//   - 道の区間の名前（「Tingi-Tamuda」）に出てくる宿場で、言語版が 2 以上（旅程表の宿場）
//   - 4 km 以内に言語版 15 以上の今の街がある（Massilia → Marseille。古代の項目は言語版が少ないため。scripts/modern.mts）
// 名前：ラテン語（Pleiades の見出し）・今の名前（今の街の英語・日本語ラベル）。日本語の名前は describe.mts で付ける
import { readFileSync, writeFileSync } from "node:fs";
import { km } from "../lib/geo.js";
import { laneKm, lanePath, LANES, PORTS } from "../lib/sea.js";

const dir = new URL("../", import.meta.url);
const g: { nodes: [number, number][]; edges: { a: number; b: number; km: number; main: number; cert: number; slope: number; name: number; itin: number; geom: string }[]; names: string[]; comp: number[] } = JSON.parse(
  readFileSync(new URL("data/graph.json", dir), "utf8"),
);

// ---------- 道の点を探す格子 ----------
const grid = new Map<string, number[]>();
const ck = (lon: number, lat: number) => `${Math.floor(lon / 0.1)},${Math.floor(lat / 0.1)}`;
g.nodes.forEach(([x, y], i) => {
  const k = ck(x, y);
  grid.set(k, [...(grid.get(k) ?? []), i]);
});
function nearest(lon: number, lat: number, maxKm: number): { node: number; d: number } | null {
  const [cx, cy] = ck(lon, lat).split(",").map(Number);
  let best: { node: number; d: number } | null = null;
  for (let dx = -1; dx <= 1; dx++)
    for (let dy = -1; dy <= 1; dy++)
      for (const i of grid.get(`${cx + dx},${cy + dy}`) ?? []) {
        const d = km([lon, lat], g.nodes[i]);
        if (d <= maxKm && (!best || d < best.d)) best = { node: i, d };
      }
  return best;
}

// ---------- 宿場の名前（区間の名前から） ----------
const norm = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z]/g, "");
const stations = new Set<string>();
for (const n of g.names) for (const p of n.split(/\s*-\s*/)) if (p.length >= 3) stations.add(norm(p));

// ---------- Pleiades と Wikidata ----------
function csv(text: string): Record<string, string>[] {
  const rows: string[][] = [];
  let row: string[] = [],
    f = "",
    q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') {
        f += '"';
        i++;
      } else if (c === '"') q = false;
      else f += c;
    } else if (c === '"') q = true;
    else if (c === ",") {
      row.push(f);
      f = "";
    } else if (c === "\n") {
      row.push(f);
      rows.push(row);
      row = [];
      f = "";
    } else if (c !== "\r") f += c;
  }
  if (f || row.length) rows.push([...row, f]);
  const [h, ...rest] = rows;
  return rest.map((r) => Object.fromEntries(h.map((k, i) => [k, r[i] ?? ""])));
}
const pleiades = csv(readFileSync(new URL("data/src/pleiades-places.csv", dir), "utf8"));
type WD = { qid: string; links: number; en: string; ja: string; article: string };
const wd = new Map<string, WD>();
for (const x of JSON.parse(readFileSync(new URL("data/src/wd-pleiades.json", dir), "utf8")).results.bindings as Record<string, { value: string }>[]) {
  const pid = x.pid.value;
  const links = Number(x.links.value);
  if ((wd.get(pid)?.links ?? -1) >= links) continue;
  wd.set(pid, { qid: x.e.value.split("/").pop()!, links, en: x.en?.value ?? "", ja: x.ja?.value ?? "", article: x.art ? decodeURIComponent(x.art.value.split("/wiki/")[1]) : "" });
}
// 今の街（scripts/modern.mts）：古代の項目（Massilia）は言語版が少ないので、近くの今の街（Marseille）を今の名前と大きさの目安に使う
type City = { links: number; en: string; ja: string; article: string };
const modern: Record<string, City | null> = JSON.parse(readFileSync(new URL("data/src/wd-modern.json", dir), "utf8"));
console.error(`Pleiades ${pleiades.length} か所・Wikidata とつながる ${wd.size}・今の街 ${Object.values(modern).filter(Boolean).length}・宿場の名前 ${stations.size}`);

const TYPES = /settlement|station|port|fort|urban|polis|colonia|municipium|city/;
type Town = { id: string; latin: string; en: string; ja: string; lon: number; lat: number; node: number; links: number; own: number; parts: number; urban: boolean; station: boolean; types: string; article: string; desc: string; qid: string; modEn: string; modJa: string; modArticle: string };
const towns: Town[] = [];
for (const p of pleiades) {
  if (!TYPES.test(p.featureTypes) || !p.reprLat || !p.reprLong) continue;
  // ローマの時代にあった場所だけ：中世より後にできた（バチカン市国・オビエド）、ローマより前に消えたものを外す
  if (Number(p.minDate) > 500 || Number(p.maxDate) < -200) continue;
  const lat = Number(p.reprLat),
    lon = Number(p.reprLong);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
  const near = nearest(lon, lat, 5);
  if (!near) continue;
  const w = wd.get(p.id);
  const mod = modern[p.id] ?? null;
  const own = w?.links ?? 0;
  const links = Math.max(own, mod?.links ?? 0);
  // Pleiades で、この場所の一部になっている場所（港・神殿・区など）の数。街の中心らしさの目安
  const parts = p.hasConnectionsWith.split(",").filter(Boolean).length;
  // 「Mediolan(i)um」→ Mediolanum、「Asturica (Augusta)」→ Asturica
  const title = p.title.replace(/(\w)\(\w+\)(\w)/g, "$1$2").replace(/\s*\(.*?\)\s*/g, " ").trim();
  const station = title.split(/[\/,]/).some((t) => stations.has(norm(t)));
  if (!(own >= 8 || (station && own >= 2) || (links >= 15 && (w || parts >= 2 || station)))) continue;
  // 今の街が古代の項目と同じなら、今の名前は付けない
  const same = mod && w && mod.article && mod.article === w.article;
  towns.push({ id: p.id, latin: title, en: w?.en ?? "", ja: w?.ja ?? "", lon: Math.round(lon * 1e5) / 1e5, lat: Math.round(lat * 1e5) / 1e5, node: near.node, links, own, parts, urban: /urban/.test(p.featureTypes), station, types: p.featureTypes, article: w?.article ?? "", desc: p.description.slice(0, 400), qid: w?.qid ?? "", modEn: !same ? (mod?.en ?? "") : "", modJa: !same ? (mod?.ja ?? "") : "", modArticle: !same ? (mod?.article ?? "") : "" });
}
// 同じ道の点や 3 km 以内に何か所も当たるとき（Massalia と古代の港、Londinium と Southwark など）は、街の中心らしいもの
// （一部になっている場所が多い・項目の言語版が多い・urban）を残し、大きさの目安はまとめたうちの最大
const plain = (s: string) => s.normalize("NFKD").replace(/[^a-z]/gi, "").toLowerCase();
const isModern = (t: Town) => !!t.en && plain(t.latin) === plain(t.en) && !t.modEn;
const score = (t: Town) => t.parts * 5 + t.own + (t.urban ? 20 : 0);
const sorted = towns.sort((a, b) => score(b) - score(a));
const picked: Town[] = [];
const used = new Set<number>();
for (let i = 0; i < sorted.length; i++) {
  if (used.has(i)) continue;
  const t = sorted[i];
  const group: Town[] = [];
  for (let j = i + 1; j < sorted.length; j++) {
    const u = sorted[j];
    if (used.has(j) || !(u.node === t.node || km([t.lon, t.lat], [u.lon, u.lat]) <= 3)) continue;
    used.add(j);
    t.links = Math.max(t.links, u.links);
    group.push(u);
  }
  // 見出しが今の名前（İstanbul）なら、まとめたうちの古代の名前で、項目も大きいもの（Constantinopolis）にする。
  // Ravenna（ラテン語も今もラヴェンナ）を港の Classis に、Haliartos を「Okaleia?」にしないよう、言語版が半分以上で、名前が確かなものだけ
  const ancient = group.find((u) => !isModern(u) && u.own >= 0.5 * t.own && !u.latin.includes("?"));
  if (isModern(t) && ancient) t.latin = ancient.latin;
  picked.push(t);
}
picked.sort((a, b) => b.links - a.links);
writeFileSync(new URL("data/towns.json", dir), JSON.stringify(picked, null, 1));
console.error(`街 ${picked.length}（大きな街 ${picked.filter((t) => t.links >= 8).length}・宿場 ${picked.filter((t) => t.station).length}・日本語の名前あり ${picked.filter((t) => t.ja).length}）`);

// ---------- 画面用のグラフ ----------
const ports: Record<string, { node: number; name: string; ja: string; lon: number; lat: number }> = {};
const nodes = [...g.nodes];
for (const [k, p] of Object.entries(PORTS)) {
  const n = nearest(p.lon, p.lat, 30);
  if (n) ports[k] = { node: n.node, name: p.name, ja: p.ja, lon: p.lon, lat: p.lat };
  else {
    // 道のない島の港（ロドス）は、港だけの点を足して船の乗り継ぎに使う
    nodes.push([p.lon, p.lat]);
    ports[k] = { node: nodes.length - 1, name: p.name, ja: p.ja, lon: p.lon, lat: p.lat };
    console.error(`  港 ${p.name}：30 km 以内に道の点がないので、港だけの点を足した`);
  }
}
const lanes = LANES.filter(([a, b]) => ports[a] && ports[b]).map(([a, b]) => [a, b, Math.round(laneKm(a, b)), lanePath(a, b).slice(1, -1)] as [string, string, number, [number, number][]]);
writeFileSync(
  new URL("public/data/graph.json", dir),
  JSON.stringify({
    nodes,
    edges: g.edges.map((e) => [e.a, e.b, e.km, e.slope, e.name, e.itin, e.cert, e.main]),
    geoms: g.edges.map((e) => e.geom),
    names: g.names,
    ports,
    lanes,
  }),
);
console.error(`港 ${Object.keys(ports).length}・航路 ${lanes.length}`);
