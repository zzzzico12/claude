// 港の表を作る（pnpm data）→ lib/ports.gen.json
// - 港のコード（UN/LOCODE の形、例 EETLL）・英語名・位置：Digitraffic の港の表（SafeSeaNet。CC BY 4.0）
// - 日本語の名前：Wikidata の UN/LOCODE（P1937）の日本語ラベル（CC0）
// 国連の UN/LOCODE の表そのものは利用条件がはっきりしないので使わない
// 形：{ "EETLL": ["Tallinn", "タリン", 59.44, 24.75], ... }（位置がないものは null）
import { readFileSync, writeFileSync } from "node:fs";

type PortRow = [string, string | null, number | null, number | null];

const UA = "advent-2026/harbor-ship-guide (https://github.com/zzzzico12/claude)";

type Feature = { locode: string; geometry: { coordinates: [number, number] } | null; properties: { locationName: string } };

async function digitraffic(): Promise<Feature[]> {
  const res = await fetch("https://meri.digitraffic.fi/api/port-call/v1/ports", { headers: { "Digitraffic-User": UA, "Accept-Encoding": "gzip" } });
  if (!res.ok) throw new Error(`Digitraffic ${res.status}`);
  return (await res.json()).ssnLocations.features;
}

async function wikidataJa(): Promise<Map<string, string>> {
  // 同じコードに複数の項目（都市と港など）があるときは、港（Q44782）を先に
  // 種類のつながり（P279*）までたどると重すぎて終わらないので、直接「港」（Q44782）とされているかだけを見る
  const query = `SELECT ?code ?ja ?isPort WHERE {
    ?i wdt:P1937 ?code ; rdfs:label ?ja . FILTER(lang(?ja) = "ja")
    BIND(EXISTS { ?i wdt:P31 wd:Q44782 } AS ?isPort)
  }`;
  // 429・5xx のときは、間を空けて取り直す（retry-after があれば従う）
  let res: Response | null = null;
  for (let i = 1; i <= 3; i++) {
    res = await fetch("https://query.wikidata.org/sparql", {
      method: "POST",
      signal: AbortSignal.timeout(90_000),
      headers: { "User-Agent": UA, Accept: "application/sparql-results+json", "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ query }),
    });
    if (res.ok || (res.status !== 429 && res.status < 500)) break;
    const wait = Number(res.headers.get("retry-after")) || 30 * i;
    console.log(`Wikidata ${res.status}：${wait}秒待って取り直します`);
    await new Promise((r) => setTimeout(r, wait * 1000));
  }
  if (!res?.ok) throw new Error(`Wikidata ${res?.status}`);
  const rows = (await res.json()).results.bindings as { code: { value: string }; ja: { value: string }; isPort: { value: string } }[];
  const out = new Map<string, { ja: string; port: boolean }>();
  for (const r of rows) {
    const code = r.code.value.replace(/\s+/g, "").toUpperCase();
    const port = r.isPort.value === "true";
    const prev = out.get(code);
    if (!prev || (port && !prev.port)) out.set(code, { ja: r.ja.value, port });
  }
  return new Map([...out].map(([k, v]) => [k, v.ja]));
}

// Wikidata が使えないとき（混んでいる・止まっている）は、前に作った表の日本語の名前を使う
let prev: Record<string, PortRow> = {};
try {
  prev = JSON.parse(readFileSync(new URL("../lib/ports.gen.json", import.meta.url), "utf8"));
} catch {
  // はじめて作るとき
}
const features = await digitraffic();
let ja: Map<string, string>;
try {
  ja = await wikidataJa();
} catch (err) {
  console.warn(`Wikidata から日本語の名前を取れませんでした（${(err as Error).message}）。前の表の名前を使います`);
  ja = new Map(Object.entries(prev).flatMap(([k, v]) => (v[1] ? [[k, v[1]] as const] : [])));
}
// 日本語の名前を手で直す・足す（フィンランドのまわりでよく出る港。Wikidata にない・都市の名前でないもの）
const JA_FIX: Record<string, string> = {
  FIHEL: "ヘルシンキ",
  FISBG: "スオメンリンナ",
  FIHMN: "ハミナ",
  FIKTK: "コトカ",
  FIMHQ: "マリエハムン",
  FITKU: "トゥルク",
  FINLI: "ナーンタリ",
  FIRAU: "ラウマ",
  FIPOR: "ポリ",
  FIUKI: "ウーシカウプンキ",
  FIHKO: "ハンコ",
  FIKOK: "コッコラ",
  FIOUL: "オウル",
  FIVAA: "ヴァーサ",
  FISKV: "スコウヴィク",
  FILAN: "ラングネス",
  FIRAA: "ラーヘ",
  FIKTP: "コトカ（ムッサロ）",
  FIINK: "インコー",
  FILOV: "ロヴィーサ",
  FIPRS: "ピエタルサーリ",
  FITOR: "トルニオ",
  FIKEM: "ケミ",
  FIKAS: "カスキネン",
  FIEUR: "エウラヨキ",
  EEMUG: "ムーガ（タリン）",
  EEPLA: "パルディスキ",
  EESIL: "シッラマエ",
  RUULU: "ウスチ＝ルガ",
  RUVYS: "ヴィソツク",
  RUPRI: "プリモルスク",
  SEKPS: "カペルシャール",
  SEARN: "ストックホルム（アーランダ）",
};
// 位置がないフィンランドの港（見る場所の候補・地図に使う）
const POS_FIX: Record<string, [number, number]> = {
  FIHEL: [60.163, 24.956],
  FIHMN: [60.539, 27.12],
  FIMHQ: [60.095, 19.926],
  FITKU: [60.435, 22.222],
};
const out: Record<string, PortRow> = {};
for (const f of features) {
  const code = f.locode.toUpperCase();
  if (!/^[A-Z]{2}[A-Z0-9]{3}$/.test(code)) continue;
  const [lon, lat] = POS_FIX[code] ? [POS_FIX[code][1], POS_FIX[code][0]] : (f.geometry?.coordinates ?? [null, null]);
  const r = (x: number | null) => (x == null ? null : Math.round(x * 1000) / 1000);
  out[code] = [f.properties.locationName.trim(), JA_FIX[code] ?? ja.get(code) ?? null, r(lat), r(lon)];
}
writeFileSync(new URL("../lib/ports.gen.json", import.meta.url), JSON.stringify(out));
const n = Object.keys(out).length;
console.log(`港 ${n.toLocaleString()} か所（日本語の名前 ${Object.values(out).filter((x) => x[1]).length.toLocaleString()}・位置 ${Object.values(out).filter((x) => x[2] != null).length.toLocaleString()}）→ lib/ports.gen.json`);
