// 飛行機を見分けるための表を作る（pnpm data）。取ったものは data/（Git 管理外）に置き、小さくした表を lib/ に書く
// 1. 機体の番号（icao24）→ 機種・登録記号：OpenSky の機体データベース（約108MB）から、旅客機・ターボプロップ・ヘリと、
//    日本の機体（84〜87 で始まる番号）だけを残し、gzip して lib/aircraft.tsv.gz（約1MB）に
// 2. 機種コード（B789 など）→ メーカー・名前：OpenSky の doc8643AircraftTypes.csv（ICAO Doc 8643）
// 3. 空港：OurAirports の airports.csv（パブリックドメイン）。大・中の空港と定期便のある空港。日本語の名前は Wikidata（CC0）から
// 4. 航空会社：便名の頭3文字（ICAO の航空会社コード）→ 名前。Wikidata（P230）の日本語・英語の名前
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { gzipSync } from "node:zlib";

const UA = "advent-calendar-demo/plane-overhead-guide (non-commercial; https://github.com/zzzzico12/claude)";
const OPENSKY = "https://s3.opensky-network.org/data-samples/metadata";

async function download(url: string, path: string) {
  if (existsSync(path)) return;
  console.log(`取得：${url}`);
  const res = await fetch(url, { headers: { "User-Agent": UA } });
  if (!res.ok) throw new Error(`${url} が HTTP ${res.status}`);
  writeFileSync(path, Buffer.from(await res.arrayBuffer()));
}

/** CSV の1行を分ける（quote で囲まれた , を考える） */
function splitCsv(line: string, quote: string): string[] {
  const out: string[] = [];
  let cur = "",
    q = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === quote) {
      if (q && line[i + 1] === quote) {
        cur += quote;
        i++;
      } else q = !q;
    } else if (ch === "," && !q) {
      out.push(cur);
      cur = "";
    } else cur += ch;
  }
  out.push(cur);
  return out;
}

function readCsv(path: string, quote = '"'): Record<string, string>[] {
  const lines = readFileSync(path, "utf8").split(/\r?\n/).filter(Boolean);
  const head = splitCsv(lines[0].replace(/^﻿/, ""), quote);
  return lines.slice(1).map((l) => {
    const c = splitCsv(l, quote);
    return Object.fromEntries(head.map((h, i) => [h, (c[i] ?? "").trim()]));
  });
}

async function sparql(query: string): Promise<Record<string, { value: string }>[]> {
  const res = await fetch(`https://query.wikidata.org/sparql?format=json&query=${encodeURIComponent(query)}`, { headers: { "User-Agent": UA, Accept: "application/sparql-results+json" } });
  if (!res.ok) throw new Error(`Wikidata が HTTP ${res.status}`);
  return ((await res.json()) as { results: { bindings: Record<string, { value: string }>[] } }).results.bindings;
}

mkdirSync("data", { recursive: true });

// ---------- 1. 機体 ----------
await download(`${OPENSKY}/aircraft-database-complete-2025-08.csv`, "data/opensky-aircraft.csv");
const aircraft = readCsv("data/opensky-aircraft.csv", "'");
const keep: string[] = [];
const usedTypes = new Set<string>();
for (const a of aircraft) {
  const tc = a.typecode,
    cls = a.icaoAircraftClass;
  if (!tc || !/^[0-9a-f]{6}$/.test(a.icao24)) continue;
  // 旅客機（ジェット）・ターボプロップ・ヘリと、日本の機体（番号 84〜87）
  const big = /^[LA]\dJ|^[LA]\dT/.test(cls);
  const jp = /^8[4-7]/.test(a.icao24);
  if (!big && !jp && !cls.startsWith("H")) continue;
  keep.push(`${a.icao24}\t${tc}\t${a.registration}`);
  usedTypes.add(tc);
}
writeFileSync("lib/aircraft.tsv.gz", gzipSync(keep.join("\n"), { level: 9 }));
console.log(`機体：${aircraft.length.toLocaleString()} 機のうち ${keep.length.toLocaleString()} 機 → lib/aircraft.tsv.gz`);

// ---------- 2. 機種 ----------
await download(`${OPENSKY}/doc8643AircraftTypes.csv`, "data/doc8643.csv");
const types: Record<string, [string, string, string]> = {};
for (const t of readCsv("data/doc8643.csv")) {
  if (!usedTypes.has(t.Designator) || types[t.Designator]) continue;
  // [メーカー, 名前, 種類（L2J：陸上機・エンジン2つ・ジェット など）]
  types[t.Designator] = [t.ManufacturerCode, t.ModelFullName, t.Description];
}
console.log(`機種：${Object.keys(types).length}`);

// ---------- 3. 空港 ----------
await download("https://davidmegginson.github.io/ourairports-data/airports.csv", "data/airports.csv");
const jaAirport = new Map<string, string>();
// 同じ ICAO コードの項目が2つあることがある（那覇は空港と自衛隊の基地）。「空港」を含む名前を選ぶ
for (const b of await sparql(`SELECT ?icao ?label WHERE { ?a wdt:P239 ?icao . ?a rdfs:label ?label FILTER(LANG(?label) = "ja") }`)) {
  const cur = jaAirport.get(b.icao.value);
  if (!cur || (!cur.includes("空港") && b.label.value.includes("空港"))) jaAirport.set(b.icao.value, b.label.value);
}
// 正式名より、ふだん呼ぶ名前のほうが分かりやすい空港（Wikidata の名前は正式名）
const JA_COMMON: Record<string, string> = { RJTT: "羽田空港", RJOO: "伊丹空港", RJGG: "中部国際空港（セントレア）", RJBE: "神戸空港" };
for (const [k, v] of Object.entries(JA_COMMON)) jaAirport.set(k, v);
const airports: Record<string, { name: string; ja?: string; iata?: string; lat: number; lon: number; country: string; city: string }> = {};
for (const a of readCsv("data/airports.csv")) {
  const icao = a.icao_code || a.gps_code;
  if (!/^[A-Z]{4}$/.test(icao)) continue;
  if (!(a.type === "large_airport" || a.type === "medium_airport" || a.scheduled_service === "yes")) continue;
  airports[icao] = { name: a.name, ...(jaAirport.get(icao) ? { ja: jaAirport.get(icao) } : {}), ...(a.iata_code ? { iata: a.iata_code } : {}), lat: Number(a.latitude_deg), lon: Number(a.longitude_deg), country: a.iso_country, city: a.municipality };
}
console.log(`空港：${Object.keys(airports).length}（日本語の名前 ${Object.values(airports).filter((a) => a.ja).length}）`);

// ---------- 4. 航空会社 ----------
const airlines: Record<string, { en?: string; ja?: string }> = {};
for (const b of await sparql(`SELECT ?code ?en ?ja WHERE { ?a wdt:P230 ?code . OPTIONAL { ?a rdfs:label ?en FILTER(LANG(?en) = "en") } OPTIONAL { ?a rdfs:label ?ja FILTER(LANG(?ja) = "ja") } }`)) {
  const code = b.code.value;
  if (!/^[A-Z]{3}$/.test(code)) continue;
  const cur = (airlines[code] ??= {});
  if (b.en && !cur.en) cur.en = b.en.value;
  if (b.ja && !cur.ja) cur.ja = b.ja.value;
}
console.log(`航空会社：${Object.keys(airlines).length}`);

// ---------- 5. 地球儀の海岸線：Natural Earth（パブリックドメイン）の 1:1億1千万。0.1° に丸めて [経度, 緯度, …] の線に ----------
await download("https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_110m_coastline.geojson", "data/ne_110m_coastline.geojson");
const coast: number[][] = [];
for (const f of (JSON.parse(readFileSync("data/ne_110m_coastline.geojson", "utf8")) as { features: { geometry: { type: string; coordinates: number[][] | number[][][] } }[] }).features) {
  const lines = (f.geometry.type === "MultiLineString" ? f.geometry.coordinates : [f.geometry.coordinates]) as number[][][];
  for (const line of lines) {
    const out: number[] = [];
    for (const [lo, la] of line) {
      const x = Math.round(lo * 10) / 10,
        y = Math.round(la * 10) / 10;
      if (out.length && out[out.length - 2] === x && out[out.length - 1] === y) continue;
      out.push(x, y);
    }
    if (out.length >= 4) coast.push(out);
  }
}
mkdirSync("public/data", { recursive: true });
writeFileSync("public/data/coast.json", JSON.stringify(coast));
console.log(`海岸線：${coast.length} 本`);

writeFileSync(
  "lib/tables.gen.ts",
  `// pnpm data で作ったファイル（手で直さない）。出典：OpenSky（機種）、OurAirports（空港）、Wikidata（日本語の名前・航空会社）\n` +
    `export const TYPES: Record<string, [string, string, string]> = ${JSON.stringify(types)};\n` +
    `export const AIRPORTS: Record<string, { name: string; ja?: string; iata?: string; lat: number; lon: number; country: string; city: string }> = ${JSON.stringify(airports)};\n` +
    `export const AIRLINES: Record<string, { en?: string; ja?: string }> = ${JSON.stringify(airlines)};\n` +
    `export const BUILT_AT = ${JSON.stringify(new Date().toISOString())};\n`,
);
console.log(`lib/tables.gen.ts：${Math.round(readFileSync("lib/tables.gen.ts").length / 1024)}KB`);
