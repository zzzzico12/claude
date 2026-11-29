// 頭上の飛行機：OpenSky の位置に、経路（VRS）・機種（OpenSky の機体データ）・行き先の天気（METAR）を足して、低い順に並べる
// 方位センサーは使わない：「半径10km 以内で、いちばん低く飛んでいる飛行機」がいちばん見えやすい、として並べる
import { aircraftOf, type AircraftInfo } from "./aircraft.js";
import { bearing, distanceKm, elevation } from "./geo.js";
import { metarOf, type Metar } from "./metar.js";
import { statesNear, type State } from "./opensky.js";
import { routeOf, type Route } from "./route.js";
import { AIRLINES, AIRPORTS } from "./tables.gen.js";

export const RADIUS_KM = 10;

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

export interface Plane {
  icao24: string;
  callsign: string;
  airline: { code: string; en?: string; ja?: string } | null;
  aircraft: AircraftInfo | null;
  lat: number;
  lon: number;
  /** 高さ（m。GPS の高度、なければ気圧高度） */
  altM: number | null;
  /** 地面の上で、自分からの距離（km）と向き（度） */
  groundKm: number;
  bearing: number;
  /** 見上げる角度（度） */
  elevation: number | null;
  /** 速さ（km/h）、進む向き（度）、上昇・降下（m/s） */
  speedKmh: number | null;
  track: number | null;
  vrate: number | null;
  category: number;
  route: (Route & { fromAirport: AirportInfo | null; toAirport: AirportInfo | null }) | null;
  /** 行き先の空港の天気 */
  weather: Metar | null;
  /** 位置の時刻（UNIX 秒） */
  seenAt: number | null;
}

const airport = (icao: string): AirportInfo | null => {
  const a = AIRPORTS[icao];
  return a ? { icao, ...a } : null;
};

/** 1機分の情報をまとめる（経路と天気は外に聞くので、失敗してもほかは出す） */
export async function describe(s: State, lat: number, lon: number): Promise<Plane> {
  const groundKm = distanceKm(lat, lon, s.lat, s.lon);
  const altM = s.geoAlt ?? s.baroAlt;
  const route = s.callsign ? await routeOf(s.callsign, s.lat, s.lon).catch(() => null) : null;
  const weather = route ? await metarOf(route.to).catch(() => null) : null;
  const code = s.callsign.match(/^([A-Z]{3})\d/)?.[1];
  return {
    icao24: s.icao24,
    callsign: s.callsign,
    airline: code ? { code, ...AIRLINES[code] } : null,
    aircraft: aircraftOf(s.icao24),
    lat: s.lat,
    lon: s.lon,
    altM,
    groundKm,
    bearing: bearing(lat, lon, s.lat, s.lon),
    elevation: altM != null ? elevation(groundKm, altM) : null,
    speedKmh: s.speed != null ? s.speed * 3.6 : null,
    track: s.track,
    vrate: s.vrate,
    category: s.category,
    route: route ? { ...route, fromAirport: airport(route.from), toAirport: airport(route.to) } : null,
    weather,
    seenAt: s.timePosition,
  };
}

/** 半径10km の円の中で、飛んでいる飛行機を低い順に */
export async function overhead(lat: number, lon: number): Promise<{ time: number; planes: Plane[] }> {
  const { time, states } = await statesNear(lat, lon, RADIUS_KM);
  const inside = states
    .filter((s) => !s.onGround && distanceKm(lat, lon, s.lat, s.lon) <= RADIUS_KM)
    .sort((a, b) => (a.geoAlt ?? a.baroAlt ?? 1e9) - (b.geoAlt ?? b.baroAlt ?? 1e9))
    .slice(0, 12);
  return { time, planes: await Promise.all(inside.map((s) => describe(s, lat, lon))) };
}

/** 軌跡の点：[時刻（UNIX 秒）, 緯度, 経度, 高さ（m）] */
export type TrailPoint = [number, number, number, number | null];

/**
 * 少し前の位置（開いたときに、すでに飛んできた道を描くため）。30秒きざみで4回ぶん（2分前まで）。
 * 時刻を30秒にそろえるので、近くの人どうしで使い回せる。OpenSky の /tracks は試験中で使えなかった（404）
 */
export async function recentTrails(lat: number, lon: number, now: number): Promise<Record<string, TrailPoint[]>> {
  const base = Math.floor(now / 30) * 30;
  const out: Record<string, TrailPoint[]> = {};
  for (const ago of [120, 90, 60, 30]) {
    const { states } = await statesNear(lat, lon, RADIUS_KM + 5, base - ago).catch(() => ({ states: [] as State[] }));
    for (const s of states) if (!s.onGround && s.timePosition) (out[s.icao24] ??= []).push([s.timePosition, s.lat, s.lon, s.geoAlt ?? s.baroAlt]);
  }
  return out;
}
