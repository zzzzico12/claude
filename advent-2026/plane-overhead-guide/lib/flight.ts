// 地球儀で選んだ1機の情報：位置（世界の一覧から）＋航空会社・機種・経路・行き先の天気
import { aircraftOf, type AircraftInfo } from "./aircraft.js";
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
}

const airport = (icao: string): AirportInfo | null => (AIRPORTS[icao] ? { icao, ...AIRPORTS[icao] } : null);

/** 世界の一覧（2分ごと、全員で使い回し）から1機を探して、情報を足す。OpenSky には新しく聞かない */
export async function flightOf(icao24: string): Promise<Flight | null> {
  const w = await world();
  const p = w.planes.find((x) => x[0] === icao24);
  if (!p) return null;
  const [, callsign, lat, lon, altM, track, speedKmh, vrate] = p;
  const route = callsign ? routeOfSync(callsign, lat, lon) : null;
  const weather = route ? await metarOf(route.to).catch(() => null) : null;
  const code = callsign.match(/^([A-Z]{3})\d/)?.[1];
  return {
    icao24,
    callsign,
    airline: code ? { code, ...AIRLINES[code] } : null,
    aircraft: aircraftOf(icao24),
    lat,
    lon,
    altM,
    speedKmh,
    track,
    vrate,
    route: route ? { ...route, fromAirport: airport(route.from), toAirport: airport(route.to) } : null,
    weather,
    time: w.time,
  };
}
