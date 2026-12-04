// 地球儀で選んだ1機の情報：今の位置と最近の軌跡（adsb.lol）＋航空会社・経路・行き先の天気
// adsb.lol に聞けないとき（1日の回数を使い切った・つながらない）は、地球儀全体の位置（数時間前）から出す
import { getStore } from "@advent/store";
import { byHex, recentTrace, type Trace } from "./adsblol.js";
import { metarOf, type Metar } from "./metar.js";
import { routeOfSync, type Route } from "./route.js";
import { AIRLINES, AIRPORTS } from "./tables.gen.js";
import { world } from "./world.js";

export interface AirportInfo {
  icao: string;
  iata?: string;
  name: string;
  ja?: string;
  city: string;
  country: string;
  lat: number;
  lon: number;
}

export interface AircraftInfo {
  /** ICAO の機種コード（B789 など） */
  typecode: string;
  /** 機種の名前（adsb.lol の機体データベース。"BOEING 737-800" など） */
  desc?: string;
  /** 登録記号（JA892A など） */
  registration?: string;
}

export interface Flight {
  icao24: string;
  callsign: string;
  airline: { code: string; en?: string; ja?: string } | null;
  aircraft: AircraftInfo | null;
  lat: number;
  lon: number;
  /** 高さ（m）、速さ（km/h）、進む向き（度）、上昇（+）・降下（-）の速さ（m/s） */
  altM: number | null;
  speedKmh: number | null;
  track: number | null;
  vrate: number | null;
  route: (Route & { fromAirport: AirportInfo | null; toAirport: AirportInfo | null }) | null;
  /** 行き先の空港の天気 */
  weather: Metar | null;
  /** 位置の時刻（UNIX 秒） */
  time: number;
  /** 今の位置（true）か、地球儀全体の位置（数時間前。false） */
  live: boolean;
  /** 最近の軌跡 [緯度, 経度, …]（古い順。adsb.lol に聞けたとき） */
  trail: number[];
}

const airport = (icao: string): AirportInfo | null => (AIRPORTS[icao] ? { icao, ...AIRPORTS[icao] } : null);

/** 同じ機体を聞くのは1分（位置）・2分（軌跡）に1回まで。近くの人どうしで使い回す */
async function cached<T>(key: string, ttl: number, get: () => Promise<T>): Promise<T> {
  const store = getStore();
  const hit = await store.get(key);
  if (hit) return JSON.parse(hit) as T;
  const v = await get();
  await store.set(key, JSON.stringify(v), ttl);
  return v;
}

export async function flightOf(icao24: string): Promise<Flight | null> {
  // 1. 今の位置と最近の軌跡（adsb.lol）。聞けなければ、地球儀全体の位置から
  const [now, trace] = await Promise.all([
    cached(`plane-overhead-guide:hex:v1:${icao24}`, 60, () => byHex(icao24)).catch(() => undefined),
    cached(`plane-overhead-guide:trace:v1:${icao24}`, 120, () => recentTrace(icao24)).catch(() => null as Trace | null),
  ]);
  let p: { callsign: string; lat: number; lon: number; altM: number | null; track: number | null; speedKmh: number | null; vrate: number | null; typecode: string | null; registration: string | null; time: number; live: boolean } | null = null;
  if (now) p = { ...now, live: true };
  else {
    const w = await world().catch(() => null);
    const x = w?.planes.find((q) => q[0] === icao24);
    if (x && w) p = { callsign: x[1], lat: x[2], lon: x[3], altM: x[4], track: x[5], speedKmh: x[6], vrate: x[7], typecode: x[8], registration: x[9], time: w.time, live: false };
  }
  if (!p) return null;
  // 2. 経路・航空会社・行き先の天気（手元の表と NOAA）
  const route = p.callsign ? routeOfSync(p.callsign, p.lat, p.lon) : null;
  const weather = route ? await metarOf(route.to).catch(() => null) : null;
  const code = p.callsign.match(/^([A-Z]{3})\d/)?.[1];
  const typecode = p.typecode ?? trace?.typecode ?? null;
  return {
    icao24,
    callsign: p.callsign,
    airline: code ? { code, ...AIRLINES[code] } : null,
    aircraft: typecode ? { typecode, desc: trace?.desc ?? undefined, registration: p.registration ?? trace?.registration ?? undefined } : null,
    lat: p.lat,
    lon: p.lon,
    altM: p.altM,
    speedKmh: p.speedKmh,
    track: p.track,
    vrate: p.vrate,
    route: route ? { ...route, fromAirport: airport(route.from), toAirport: airport(route.to) } : null,
    weather,
    time: p.time,
    live: p.live,
    trail: trace?.points ?? [],
  };
}
