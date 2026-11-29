// GET /api/overhead?lat=35.55&lon=139.78[&history=1]  半径10km の中を飛んでいる飛行機を、低い順に（機種・経路・行き先の天気つき）。history=1 で2分前までの軌跡も
// 位置は約100m 単位に丸めて使い、保存・記録はしない
import { errorResponse, HttpError, json } from "../lib/http.js";
import { overhead, RADIUS_KM, recentTrails } from "../lib/overhead.js";
import { ATTRIBUTION } from "../lib/sources.js";

export async function GET(request: Request): Promise<Response> {
  try {
    const q = new URL(request.url).searchParams;
    const lat = Number(q.get("lat")),
      lon = Number(q.get("lon"));
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) throw new HttpError(400, "lat と lon に位置（度）を入れてください");
    const la = Math.round(lat * 1000) / 1000,
      lo = Math.round(lon * 1000) / 1000;
    const r = await overhead(la, lo);
    // ?history=1：開いたときだけ、2分前までの位置も返す（軌跡を描くため。OpenSky に4回多く聞く）
    const trails = q.get("history") === "1" ? await recentTrails(la, lo, r.time) : undefined;
    return json(200, { radiusKm: RADIUS_KM, ...r, ...(trails ? { trails } : {}), attribution: ATTRIBUTION }, "no-store");
  } catch (err) {
    return errorResponse(err);
  }
}
