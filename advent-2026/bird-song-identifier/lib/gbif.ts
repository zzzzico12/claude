// GBIF の観察記録で絞り込む（ブラウザからも評価からも使う。GBIF の API はキー不要で、ブラウザから直接聞ける）
// 録音した場所のまわり（緯度 ±0.5° ≒ 55 km の四角）で、録音した月とその前後1か月に記録がある鳥の種を数える
// 種は GBIF の種の番号で比べる（BirdNET と GBIF で学名が違うことがあるので。lib/gbif-keys.json）
const API = "https://api.gbif.org/v1/occurrence/search";
/** 記録がこれより少ないときは、範囲を3倍に広げて聞き直す（山の中・海の上など） */
const MIN_RECORDS = 300;

export interface Area {
  lat: number;
  lon: number;
  /** 1〜12 */
  month: number;
}

export interface Occurrence {
  /** GBIF の種の番号 → 記録の数 */
  counts: Map<number, number>;
  /** 範囲の中の記録の数（鳥すべて） */
  total: number;
  /** 使った範囲（緯度 ±deg、月） */
  deg: number;
  months: number[];
}

/** 前後1か月（12月なら 11・12・1月） */
export const monthsAround = (m: number) => [((m + 10) % 12) + 1, m, (m % 12) + 1];

async function query(a: Area, deg: number): Promise<Occurrence> {
  const dLon = deg / Math.max(0.2, Math.cos((a.lat * Math.PI) / 180));
  const months = monthsAround(a.month);
  const q = new URLSearchParams({
    taxonKey: "212", // 鳥類（Aves）
    decimalLatitude: `${(a.lat - deg).toFixed(3)},${(a.lat + deg).toFixed(3)}`,
    decimalLongitude: `${(a.lon - dLon).toFixed(3)},${(a.lon + dLon).toFixed(3)}`,
    hasCoordinate: "true",
    hasGeospatialIssue: "false",
    limit: "0",
    facet: "speciesKey",
    facetLimit: "3000",
  });
  // 月は同じ名前で並べると「どれか」になる
  for (const m of months) q.append("month", String(m));
  const res = await fetch(`${API}?${q}`);
  if (!res.ok) throw new Error(`GBIF が HTTP ${res.status} を返しました`);
  const j = (await res.json()) as { count: number; facets: { counts: { name: string; count: number }[] }[] };
  const counts = new Map<number, number>();
  for (const c of j.facets[0]?.counts ?? []) counts.set(Number(c.name), c.count);
  return { counts, total: j.count, deg, months };
}

export async function occurrences(a: Area): Promise<Occurrence> {
  const near = await query(a, 0.5);
  if (near.total >= MIN_RECORDS) return near;
  return query(a, 1.5);
}
