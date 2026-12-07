// 地名の位置を決める部品（Wikidata → なければ Nominatim）。問い合わせは data/geo-cache.json にキャッシュ
import { existsSync, readFileSync, writeFileSync } from "node:fs";

const UA = "advent-2026/darwin-voyage-map (https://github.com/zzzzico12/claude)";
const dir = new URL("../", import.meta.url);
const cachePath = new URL("data/geo-cache.json", dir);
const cache: Record<string, unknown> = existsSync(cachePath) ? JSON.parse(readFileSync(cachePath, "utf8")) : {};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function getJson(url: string, wait = 300): Promise<unknown> {
  if (url in cache) return cache[url];
  for (let k = 0; ; k++) {
    const r = await fetch(url, { headers: { "User-Agent": UA } });
    if (r.ok) {
      const d = await r.json();
      cache[url] = d;
      await sleep(wait);
      return d;
    }
    if (k >= 3) throw new Error(`${r.status} ${url}`);
    await sleep(3000 * (k + 1));
  }
}

export type Hit = { lat: number; lon: number; label: string; qid?: string; source: "wikidata" | "nominatim" };

/** 国名（英語）→ Wikidata の国の QID の英語の名前とくらべる */
const TERRITORY: Record<string, string> = {
  "falkland islands": "united kingdom",
  "saint helena": "united kingdom",
  "ascension island": "united kingdom",
  "french polynesia": "france",
  "cocos keeling islands": "australia",
  "galapagos islands": "ecuador",
  "saint helena, ascension and tristan da cunha": "united kingdom",
};
const sameCountry = (a0: string, b0: string) => {
  const t = (s: string) => TERRITORY[s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[()]/g, "").replace(/\s+/g, " ").trim()] ?? s;
  const a = t(a0),
    b = t(b0);
  const n = (s: string) => s.toLowerCase().replace(/^the /, "").replace(/[^a-z]/g, "");
  return !a || !b || n(a) === n(b) || n(a).includes(n(b)) || n(b).includes(n(a));
};

const countryLabel = new Map<string, string>();
/** 場所の種類と、Wikidata の説明文が合いそうか（Buenos Aires で州より市を選ぶため） */
const KIND_RE: Record<string, RegExp> = {
  port: /\b(city|town|capital|port|village|municipality|commune|settlement|locality|neighbou?rhood|harbou?r)\b/i,
  town: /\b(city|town|capital|port|village|municipality|commune|settlement|locality|neighbou?rhood)\b/i,
  island: /\b(island|islet|atoll|archipelago)\b/i,
  archipelago: /\b(archipelago|islands)\b/i,
  river: /\b(river|stream|creek)\b/i,
  mountain: /\b(mountain|peak|volcano|hill|summit|range)\b/i,
};
async function wikidata(q: string, country: string, kind = ""): Promise<Hit | null> {
  const s = (await getJson(`https://www.wikidata.org/w/api.php?action=wbsearchentities&format=json&language=en&type=item&limit=7&search=${encodeURIComponent(q)}`)) as {
    search?: { id: string; label?: string; description?: string }[];
  };
  // 種類に合う説明文の候補を先に（順番はそのまま）
  const re = KIND_RE[kind];
  const ranked = [...(s.search ?? [])].sort((a, b) => (re ? Number(re.test(b.description ?? "")) - Number(re.test(a.description ?? "")) : 0));
  const ids = ranked.map((x) => x.id);
  if (!ids.length) return null;
  const e = (await getJson(`https://www.wikidata.org/w/api.php?action=wbgetentities&format=json&props=claims|labels&languages=en&ids=${ids.join("|")}`)) as {
    entities: Record<string, { labels?: { en?: { value: string } }; claims?: Record<string, { mainsnak?: { datavalue?: { value?: { latitude?: number; longitude?: number; id?: string } } } }[]> }>;
  };
  // 国の名前（まとめて引く）
  const cids = new Set<string>();
  for (const id of ids) for (const c of e.entities[id]?.claims?.P17 ?? []) if (c.mainsnak?.datavalue?.value?.id) cids.add(c.mainsnak.datavalue.value.id);
  const need = [...cids].filter((c) => !countryLabel.has(c));
  if (need.length) {
    const ce = (await getJson(`https://www.wikidata.org/w/api.php?action=wbgetentities&format=json&props=labels&languages=en&ids=${need.join("|")}`)) as { entities: Record<string, { labels?: { en?: { value: string } } }> };
    for (const [k, v] of Object.entries(ce.entities)) countryLabel.set(k, v.labels?.en?.value ?? "");
  }
  for (const id of ids) {
    const ent = e.entities[id];
    const co = ent?.claims?.P625?.[0]?.mainsnak?.datavalue?.value;
    if (!co?.latitude) continue;
    const cs = (ent.claims?.P17 ?? []).map((c) => countryLabel.get(c.mainsnak?.datavalue?.value?.id ?? "") ?? "");
    if (country && cs.length && !cs.some((c) => sameCountry(c, country))) continue;
    return { lat: co.latitude, lon: co.longitude!, label: ent.labels?.en?.value ?? q, qid: id, source: "wikidata" };
  }
  return null;
}

async function nominatim(q: string, country: string): Promise<Hit | null> {
  const d = (await getJson(`https://nominatim.openstreetmap.org/search?format=json&limit=1&accept-language=en&q=${encodeURIComponent(country ? `${q}, ${country}` : q)}`, 1100)) as {
    lat: string;
    lon: string;
    display_name: string;
  }[];
  return d[0] ? { lat: Number(d[0].lat), lon: Number(d[0].lon), label: d[0].display_name.split(",")[0], source: "nominatim" } : null;
}

export async function locate(q: string, country: string, kind = ""): Promise<Hit | null> {
  const hit = (await wikidata(q, country, kind)) ?? (await nominatim(q, country));
  // 「Berkeley Sound, East Falkland」のように補足が付いた名前は、補足を外してもう一度
  if (!hit && q.includes(",")) return locate(q.split(",")[0].trim(), country, kind);
  return hit;
}


export function saveCache() {
  writeFileSync(cachePath, JSON.stringify(cache));
}
