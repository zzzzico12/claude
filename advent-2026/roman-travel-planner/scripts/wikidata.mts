// Pleiades の街に Wikidata をつなぐ（pnpm wikidata）→ data/src/wd-pleiades.json（QLever の答えと同じ形）
//
// QLever（SPARQL）が 1 時間の問い合わせの上限で使えなかったので、Wikidata の通常の API で：
// 1. 道路の点から 5 km 以内にある Pleiades の集落・宿場・港・砦の ID を 50 件ずつ、検索（haswbstatement:P1584=…|…）で Wikidata の項目に
// 2. 項目の英語・日本語の名前、言語版の数、英語版の記事（wbgetentities、50 件ずつ）
// 3. Pleiades が「古代の街」だけの項目（Massilia など、言語版が少ない）につながるときは、所在地（P131）の今の街（Marseille）を
//    座標が 15 km 以内なら「今の街」として足す（大きさの目安と今の名前に使う）
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { km } from "../lib/geo.js";

const UA = "advent-2026/roman-travel-planner (https://github.com/zzzzico12/claude)";
const dir = new URL("../", import.meta.url);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function api(params: Record<string, string>) {
  const url = `https://www.wikidata.org/w/api.php?${new URLSearchParams({ format: "json", ...params })}`;
  for (let k = 0; ; k++) {
    // 接続が切れたときも、少し待ってやり直す
    const r = await fetch(url, { headers: { "User-Agent": UA } }).catch(() => null);
    if (r?.ok) {
      await sleep(300);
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

// Pleiades の CSV から、道の近くの街の ID（towns.mts と同じ条件）
const text = readFileSync(new URL("data/src/pleiades-places.csv", dir), "utf8");
const header = text.slice(0, text.indexOf("\n")).split(",");
const iId = header.indexOf("id"),
  iLat = header.indexOf("reprLat"),
  iLon = header.indexOf("reprLong"),
  iTy = header.indexOf("featureTypes");
const ids: string[] = [];
{
  // 引用符の中のカンマ・改行に気をつけて 1 行ずつ
  let row: string[] = [],
    f = "",
    q = false;
  for (let i = text.indexOf("\n") + 1; i < text.length; i++) {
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
      const lat = Number(row[iLat]),
        lon = Number(row[iLon]);
      if (/settlement|station|port|fort|urban/.test(row[iTy] ?? "") && row[iLat] && Number.isFinite(lat) && Number.isFinite(lon) && nearRoad(lon, lat)) ids.push(row[iId]);
      row = [];
      f = "";
    } else if (c !== "\r") f += c;
  }
}
console.error(`道の近くの Pleiades の街：${ids.length}`);

const cachePath = new URL("data/src/wd-search-cache.json", dir);
const cache: Record<string, string[]> = existsSync(cachePath) ? JSON.parse(readFileSync(cachePath, "utf8")) : {};
const qids = new Set<string>();
for (let k = 0; k < ids.length; k += 50) {
  const batch = ids.slice(k, k + 50);
  const key = batch.join(",");
  if (!cache[key]) {
    const d = await api({ action: "query", list: "search", srlimit: "100", srsearch: `haswbstatement:${batch.map((x) => `P1584=${x}`).join("|")}` });
    cache[key] = (d.query?.search ?? []).map((x: { title: string }) => x.title);
    if ((k / 50) % 10 === 0) {
      writeFileSync(cachePath, JSON.stringify(cache));
      console.error(`  検索 ${k} / ${ids.length}`);
    }
  }
  for (const q of cache[key]) qids.add(q);
}
writeFileSync(cachePath, JSON.stringify(cache));
console.error(`Wikidata の項目：${qids.size}`);

type Ent = {
  claims?: Record<string, { mainsnak?: { datavalue?: { value?: unknown } } }[]>;
  labels?: Record<string, { value: string }>;
  sitelinks?: Record<string, { title: string }>;
};
const entPath = new URL("data/src/wd-entities.json", dir);
const entCache: Record<string, Ent> = existsSync(entPath) ? JSON.parse(readFileSync(entPath, "utf8")) : {};
async function entities(all: string[], props: string) {
  const list = all.filter((q) => !entCache[q]);
  for (let k = 0; k < list.length; k += 50) {
    const d = await api({ action: "wbgetentities", ids: list.slice(k, k + 50).join("|"), props, languages: "en|ja" });
    // 座標・所在地・Pleiades の ID 以外の主張は捨てて小さく保存する
    for (const [q, e] of Object.entries<Ent>(d.entities)) {
      const claims = Object.fromEntries(["P625", "P131", "P1584"].filter((p) => e.claims?.[p]).map((p) => [p, e.claims![p].map((c) => ({ mainsnak: { datavalue: { value: c.mainsnak?.datavalue?.value } } }))]));
      entCache[q] = { claims, labels: e.labels, sitelinks: Object.fromEntries(Object.entries(e.sitelinks ?? {}).map(([k2, v]) => [k2, { title: v.title }])) };
    }
    if ((k / 50) % 10 === 0) writeFileSync(entPath, JSON.stringify(entCache));
    if ((k / 50) % 10 === 0) console.error(`  項目 ${k} / ${list.length}`);
  }
  writeFileSync(entPath, JSON.stringify(entCache));
  return Object.fromEntries(all.filter((q) => entCache[q]).map((q) => [q, entCache[q]]));
}
const nLinks = (e: Ent) => Object.keys(e.sitelinks ?? {}).filter((s) => s.endsWith("wiki") && s !== "commonswiki" && s !== "specieswiki").length;
const coord = (e: Ent): [number, number] | null => {
  const v = e.claims?.P625?.[0]?.mainsnak?.datavalue?.value as { latitude: number; longitude: number } | undefined;
  return v ? [v.longitude, v.latitude] : null;
};
const ents = await entities([...qids], "claims|labels|sitelinks");
const admin = new Set<string>();
for (const e of Object.values(ents)) for (const c of e.claims?.P131 ?? []) admin.add((c.mainsnak?.datavalue?.value as { id: string })?.id);
admin.delete(undefined as unknown as string);
const mods = await entities([...admin].filter((q) => !ents[q]), "claims|labels|sitelinks");
Object.assign(mods, ents);

const bindings: Record<string, { value: string }>[] = [];
const art = (e: Ent) => `https://en.wikipedia.org/wiki/${encodeURIComponent(e.sitelinks!.enwiki.title.replace(/ /g, "_"))}`;
for (const [q, e] of Object.entries(ents)) {
  const links = nLinks(e);
  const here = coord(e);
  // 今の街：所在地のうち、座標が 15 km 以内で、言語版がいちばん多いもの
  let mod: [string, Ent] | null = null;
  for (const c of e.claims?.P131 ?? []) {
    const m = (c.mainsnak?.datavalue?.value as { id: string } | undefined)?.id;
    const me = m ? mods[m] : undefined;
    const at = me && coord(me);
    if (!me || !at || !here || km(here, at) > 15) continue;
    if (!mod || nLinks(me) > nLinks(mod[1])) mod = [m!, me];
  }
  for (const c of e.claims?.P1584 ?? []) {
    const pid = c.mainsnak?.datavalue?.value as string | undefined;
    if (!pid) continue;
    const b: Record<string, { value: string }> = { e: { value: `http://www.wikidata.org/entity/${q}` }, pid: { value: pid }, links: { value: String(links) } };
    if (e.labels?.en) b.en = { value: e.labels.en.value };
    if (e.labels?.ja) b.ja = { value: e.labels.ja.value };
    if (e.sitelinks?.enwiki) b.art = { value: art(e) };
    if (mod && nLinks(mod[1]) > links) {
      const [m, me] = mod;
      b.mod = { value: m };
      b.modLinks = { value: String(nLinks(me)) };
      if (me.labels?.en) b.modEn = { value: me.labels.en.value };
      if (me.labels?.ja) b.modJa = { value: me.labels.ja.value };
      if (me.sitelinks?.enwiki) b.modArt = { value: art(me) };
    }
    bindings.push(b);
  }
}
writeFileSync(new URL("data/src/wd-pleiades.json", dir), JSON.stringify({ results: { bindings } }));
console.error(`保存：${bindings.length}（日本語の名前あり ${bindings.filter((b) => b.ja).length}・今の街を足した ${bindings.filter((b) => b.mod).length}）`);
