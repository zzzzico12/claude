// GET /api/overhead?lat=35.55&lon=139.78  半径10km の中を飛んでいる飛行機を、低い順に（機種・経路・行き先の天気つき）
// 位置は約100m 単位に丸めて使い、保存・記録はしない
import { errorResponse, HttpError, json } from "../lib/http.js";
import { overhead, RADIUS_KM } from "../lib/overhead.js";
import { ATTRIBUTION } from "../lib/sources.js";

export async function GET(request: Request): Promise<Response> {
  try {
    const q = new URL(request.url).searchParams;
    const lat = Number(q.get("lat")),
      lon = Number(q.get("lon"));
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) throw new HttpError(400, "lat と lon に位置（度）を入れてください");
    const r = await overhead(Math.round(lat * 1000) / 1000, Math.round(lon * 1000) / 1000);
    return json(200, { radiusKm: RADIUS_KM, ...r, attribution: ATTRIBUTION }, "no-store");
  } catch (err) {
    return errorResponse(err);
  }
}
