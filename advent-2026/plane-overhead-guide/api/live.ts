// GET /api/live?lat=35.5&lon=139.8  拡大して見ているところの、今の位置（adsb.lol）。経路と、16分前までの軌跡つき
// 近くを見ている人どうしで使い回して2分ごと。1日の回数を使い切ったときは 429（画面は地球儀全体の位置だけにする）
import { errorResponse, HttpError } from "../lib/http.js";
import { live } from "../lib/live.js";
import { ATTRIBUTION } from "../lib/sources.js";

export async function GET(request: Request): Promise<Response> {
  try {
    const q = new URL(request.url).searchParams;
    const lat = Number(q.get("lat")),
      lon = Number(q.get("lon"));
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) throw new HttpError(400, "lat と lon に緯度・経度を入れてください");
    return new Response(JSON.stringify({ ...(await live(lat, lon)), attribution: ATTRIBUTION }), {
      headers: { "Content-Type": "application/json; charset=utf-8", "Access-Control-Allow-Origin": "*", "Cache-Control": "public, max-age=30, s-maxage=60" },
    });
  } catch (err) {
    return errorResponse(err);
  }
}
