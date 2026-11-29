// GET /api/plane?icao24=86222e&callsign=JAL2010&lat=34.7&lon=135.5  地球儀で押した1機の、機種・経路・行き先の天気（OpenSky には聞かない）
import { aircraftOf } from "../lib/aircraft.js";
import { errorResponse, HttpError, json } from "../lib/http.js";
import { metarOf } from "../lib/metar.js";
import { routeOf } from "../lib/route.js";
import { AIRLINES, AIRPORTS } from "../lib/tables.gen.js";

export async function GET(request: Request): Promise<Response> {
  try {
    const q = new URL(request.url).searchParams;
    const icao24 = (q.get("icao24") ?? "").toLowerCase();
    const callsign = (q.get("callsign") ?? "").trim().toUpperCase();
    const lat = Number(q.get("lat")),
      lon = Number(q.get("lon"));
    if (!/^[0-9a-f]{6}$/.test(icao24) || !Number.isFinite(lat) || !Number.isFinite(lon)) throw new HttpError(400, "icao24・lat・lon を入れてください");
    const route = callsign ? await routeOf(callsign, lat, lon).catch(() => null) : null;
    const weather = route ? await metarOf(route.to).catch(() => null) : null;
    const code = callsign.match(/^([A-Z]{3})\d/)?.[1];
    const ap = (c: string) => (AIRPORTS[c] ? { icao: c, ...AIRPORTS[c] } : null);
    return json(
      200,
      {
        icao24,
        callsign,
        airline: code ? { code, ...AIRLINES[code] } : null,
        aircraft: aircraftOf(icao24),
        route: route ? { ...route, fromAirport: ap(route.from), toAirport: ap(route.to) } : null,
        weather,
      },
      "public, max-age=300",
    );
  } catch (err) {
    return errorResponse(err);
  }
}
