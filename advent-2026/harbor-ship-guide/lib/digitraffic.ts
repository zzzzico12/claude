// Digitraffic（Fintraffic）の海の API から、フィンランドの海の船をまとめて取る（CC BY 4.0。キー不要、Digitraffic-User で名乗る）
// - 位置（/api/ais/v1/locations）：25秒ごと
// - 船の情報（名前・種類・大きさ・行き先。/api/ais/v1/vessels、7日分）：10分ごと
// - 入港の届け出（Portnet。/api/port-call/v1/port-calls、着く予定が3日前〜5日後のもの）：10分ごと
//   v1 は 2027-07-01 になくなる予定。v2（visits）には前の港・次の港・MMSI がないので、v1 を使う
// 関数の中で覚えておき（同じ関数が動いているあいだ）、そのうえで配信網に30秒キャッシュさせる（api/ships.ts）

const BASE = "https://meri.digitraffic.fi";
const UA = "advent-2026/harbor-ship-guide (https://github.com/zzzzico12/claude)";

export interface RawLocation {
  mmsi: number;
  lon: number;
  lat: number;
  sog: number;
  cog: number;
  heading: number;
  navStat: number;
  t: number;
}
export interface RawVessel {
  mmsi: number;
  name: string;
  callSign: string;
  imo: number;
  shipType: number;
  destination: string;
  eta: number;
  draught: number;
  referencePointA: number;
  referencePointB: number;
  referencePointC: number;
  referencePointD: number;
  timestamp: number;
}
export interface RawPortCall {
  portCallId: number;
  portToVisit: string;
  prevPort: string | null;
  nextPort: string | null;
  mmsi: number;
  imoLloyds: number;
  vesselName: string;
  agentInfo: { name: string; role: number }[];
  portAreaDetails: { eta: string | null; etd: string | null; ata: string | null; atd: string | null; berthName: string | null; portAreaName: string | null }[];
}

async function get<T>(path: string): Promise<T> {
  const res = await fetch(BASE + path, { headers: { "Digitraffic-User": UA, "Accept-Encoding": "gzip" }, signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`Digitraffic ${path.split("?")[0]} ${res.status}`);
  return (await res.json()) as T;
}

type Entry<T> = { at: number; value: Promise<T> };
const memo: Record<string, Entry<unknown>> = {};
/** ttl ミリ秒のあいだ使い回す。失敗したら忘れる */
function cached<T>(key: string, ttl: number, load: () => Promise<T>): Promise<T> {
  const e = memo[key] as Entry<T> | undefined;
  if (e && Date.now() - e.at < ttl) return e.value;
  const value = load();
  memo[key] = { at: Date.now(), value };
  value.catch(() => delete memo[key]);
  return value;
}

export function locations(): Promise<RawLocation[]> {
  return cached("loc", 25_000, async () => {
    const j = await get<{ features: { geometry: { coordinates: [number, number] }; properties: { mmsi: number; sog: number; cog: number; heading: number; navStat: number; timestampExternal: number } }[] }>("/api/ais/v1/locations");
    return j.features.map((f) => ({
      mmsi: f.properties.mmsi,
      lon: f.geometry.coordinates[0],
      lat: f.geometry.coordinates[1],
      sog: f.properties.sog,
      cog: f.properties.cog,
      heading: f.properties.heading,
      navStat: f.properties.navStat,
      t: f.properties.timestampExternal,
    }));
  });
}

export function vessels(): Promise<Map<number, RawVessel>> {
  return cached("ves", 600_000, async () => {
    const list = await get<RawVessel[]>(`/api/ais/v1/vessels?from=${Date.now() - 7 * 86400_000}`);
    return new Map(list.map((v) => [v.mmsi, v]));
  });
}

export function portCalls(): Promise<RawPortCall[]> {
  return cached("pc", 600_000, async () => {
    const iso = (d: number) => new Date(d).toISOString().replace(/\.\d+Z$/, "Z");
    const now = Date.now();
    const j = await get<{ portCalls: RawPortCall[] }>(`/api/port-call/v1/port-calls?etaFrom=${iso(now - 3 * 86400_000)}&etaTo=${iso(now + 5 * 86400_000)}`);
    return j.portCalls;
  });
}
