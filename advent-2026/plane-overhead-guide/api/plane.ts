// GET /api/plane?icao24=86222e  地球儀で押した1機の、航空会社・機種・経路・行き先の天気（世界の一覧から。OpenSky には新しく聞かない）
import { flightOf } from "../lib/flight.js";
import { errorResponse, HttpError, json } from "../lib/http.js";

export async function GET(request: Request): Promise<Response> {
  try {
    const icao24 = (new URL(request.url).searchParams.get("icao24") ?? "").toLowerCase();
    if (!/^[0-9a-f]{6}$/.test(icao24)) throw new HttpError(400, "icao24 に機体の番号（6桁の16進数）を入れてください");
    const f = await flightOf(icao24);
    if (!f) throw new HttpError(404, "その飛行機は、もう一覧にいません（着陸したか、受信網の外に出ました）");
    return json(200, f, "public, max-age=60");
  } catch (err) {
    return errorResponse(err);
  }
}
