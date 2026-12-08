// 古代の街の「今の街」を座標で探す（pnpm modern）→ data/src/wd-modern.json
//
// Pleiades の古代の街は、Wikidata で古代だけの項目（Massilia、言語版 1）につながることが多く、大きさの目安にならない。
// そこで、道の近くの古代の街のうち、中心らしい（Pleiades で一部になっている場所が 2 以上、または都市・港）のに言語版が 60 未満のものについて、
// Wikidata の検索（haswbstatement:P1082 -haswbstatement:P576 -haswbstatement:P36 nearcoord:4km,緯度,経度＝人口があり、なくなっていない、4 km 以内の項目）の
// （首都 P36 を持つ国・州は外す）上位 10 件のうち、言語版がいちばん多いものを今の街とする（県・地方の項目は名前で外す）。
// QLever・WDQS は混んでいて使えなかった（2026-12-08）ので、Wikidata の通常の API で 1 か所ずつ
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { km } from "../lib/geo.js";

const UA = "advent-2026/roman-travel-planner (https://github.com/zzzzico12/claude)";
const dir = new URL("../", import.meta.url);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function api(params: Record<string, string>) {
  const url = `https://www.wikidata.org/w/api.php?${new URLSearchParams({ format: "json", formatversion: "2", ...params })}`;
  for (let k = 0; ; k++) {
    const r = await fetch(url, { headers: { "User-Agent": UA } }).catch(() => null);
    if (r?.ok) {
      await sleep(250);
      return r.json();
    }
    if (k >= 4) throw new Error(`${r?.status ?? "network"}`);
    await sleep(5000 * (k + 1));
  }
}

const g: { nodes: [number, number][] } = JSON.parse(readFileSync(new URL("data/graph.json", dir), "utf8"));
const grid = new Map<string, number[]>();
const ck = (lon: number, lat: number) => `${Math.floor(lon / 0.1)},${Math.floor(lat / 0.1)}`;
g.nodes.forEach(([x, y], i) => grid.set(ck(x, y), [...(grid.get(ck(x, y)) ?? []), i]));
const nearRoad = (lon: number, lat: number) => {
  const [cx, cy] = ck(lon, lat).split(",").map(Number);
  for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (const i of grid.get(`${cx + dx},${cy + dy}`) ?? []) if (km([lon, lat], g.nodes[i]) <= 5) return true;
  return false;
};

// Wikidata の項目の言語版の数（wikidata.mts の結果）
const own = new Map<string, number>();
for (const x of JSON.parse(readFileSync(new URL("data/src/wd-pleiades.json", dir), "utf8")).results.bindings as Record<string, { value: string }>[])
  own.set(x.pid.value, Math.max(own.get(x.pid.value) ?? 0, Number(x.links.value)));

// Pleiades（引用符の中のカンマ・改行に気をつけて読む）
const text = readFileSync(new URL("data/src/pleiades-places.csv", dir), "utf8");
const rows: string[][] = [];
{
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
}
const [h, ...body] = rows;
const col = (r: string[], k: string) => r[h.indexOf(k)] ?? "";
const targets = body.filter((r) => {
  if (!/settlement|urban|polis|colonia|port/.test(col(r, "featureTypes"))) return false;
  if (Number(col(r, "minDate")) > 500 || Number(col(r, "maxDate")) < -200) return false;
  // Lugdunum（言語版 32）・Augusta Treverorum（19）のように、古代の項目がそこそこ大きくても今の街のほうがずっと大きいことがある
  if ((own.get(col(r, "id")) ?? 0) >= 60) return false;
  if (col(r, "hasConnectionsWith").split(",").filter(Boolean).length < 2 && !/urban|port/.test(col(r, "featureTypes"))) return false;
  const lat = Number(col(r, "reprLat")),
    lon = Number(col(r, "reprLong"));
  return col(r, "reprLat") !== "" && Number.isFinite(lat) && Number.isFinite(lon) && nearRoad(lon, lat);
});
console.error(`今の街を探す古代の街：${targets.length}`);

type Mod = { qid: string; links: number; en: string; ja: string; article: string } | null;
const REGION = /\b(province|region|governorate|department|district|county|prefecture|wilaya|oblast|arrondissement|metropolitan|municipality of|canton|state|kingdom|empire|diocese)\b/i;
const outPath = new URL("data/src/wd-modern.json", dir);
const out: Record<string, Mod> = existsSync(outPath) ? JSON.parse(readFileSync(outPath, "utf8")) : {};
let n = 0;
for (const r of targets) {
  const pid = col(r, "id");
  if (pid in out) continue;
  const lat = Number(col(r, "reprLat")),
    lon = Number(col(r, "reprLong"));
  const sr = await api({ action: "query", list: "search", srlimit: "10", srsearch: `haswbstatement:P1082 -haswbstatement:P576 -haswbstatement:P36 nearcoord:4km,${lat},${lon}` });
  const ids: string[] = (sr.query?.search ?? []).map((x: { title: string }) => x.title);
  let best: Mod = null;
  if (ids.length) {
    const d = await api({ action: "wbgetentities", ids: ids.join("|"), props: "sitelinks|labels", languages: "en|ja" });
    for (const [q, e] of Object.entries<{ sitelinks?: Record<string, { title: string }>; labels?: Record<string, { value: string }> }>(d.entities)) {
      const en = e.labels?.en?.value ?? "";
      if (REGION.test(en)) continue;
      const links = Object.keys(e.sitelinks ?? {}).filter((s) => s.endsWith("wiki") && s !== "commonswiki" && s !== "specieswiki").length;
      if (links >= 15 && (!best || links > best.links)) best = { qid: q, links, en, ja: e.labels?.ja?.value ?? "", article: e.sitelinks?.enwiki?.title?.replace(/ /g, "_") ?? "" };
    }
  }
  out[pid] = best;
  if (++n % 25 === 0) {
    writeFileSync(outPath, JSON.stringify(out, null, 1));
    console.error(`  ${n} / ${targets.length}`);
  }
}
writeFileSync(outPath, JSON.stringify(out, null, 1));
const found = Object.values(out).filter(Boolean);
console.error(`今の街が見つかった：${found.length} / ${Object.keys(out).length}`);
