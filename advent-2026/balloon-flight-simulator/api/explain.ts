// POST /api/explain  { "lat": 35.68, "lon": 139.77, "t": 1765065600000 }
// 風船の旅の解説。軌跡はサーバーで計算し直す。全体で1日10回・1人3回。同じ場所（約 1 km）・同じ時刻（10 分）は使い回す
import { dailyLimit, getStore, hashKey } from "@advent/store";
import { explainFlight } from "../lib/explain.js";
import { errorResponse, HttpError, json } from "../lib/http.js";

export async function POST(request: Request): Promise<Response> {
  try {
    let b: { lat?: unknown; lon?: unknown; t?: unknown };
    try {
      b = await request.json();
    } catch {
      throw new HttpError(400, "JSON で送ってください");
    }
    const lat = Number(b.lat),
      lon = Number(b.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 85 || Math.abs(lon) > 180) throw new HttpError(400, "lat・lon を入れてください");
    // 放す時刻は「今」だけ（予報のある範囲）。10 分にそろえて使い回す
    const now = Date.now();
    let t = Number(b.t);
    if (!Number.isFinite(t) || Math.abs(t - now) > 3 * 3600_000) t = now;
    t = Math.floor(t / 600_000) * 600_000;

    const store = getStore();
    const key = `balloon-flight-simulator:explain:v2:${await hashKey(JSON.stringify([lat.toFixed(2), lon.toFixed(2), t]))}`;
    const cached = await store.get(key);
    if (cached) return json(200, { ...JSON.parse(cached), cached: true });
    const ip = (request.headers.get("x-forwarded-for") ?? "local").split(",")[0].trim();
    const limited = await dailyLimit(store, { app: "balloon-flight-simulator", ip, total: 10, perIp: 3 });
    if (limited) return json(429, { error: limited, code: "limit" });
    // Vercel の制限時間（60 秒）を超えると、JSON ではない「An error occurred…」が返り、画面で読めなかった。50 秒で打ち切る
    const r = await Promise.race([
      explainFlight(store, lat, lon, t),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new HttpError(504, "解説を作るのに時間がかかりすぎました（風や地名のデータが混んでいます）。少し待ってから、もう一度押してください")), 50_000),
      ),
    ]);
    const out = { text: r.text, unmatchedNumbers: r.unmatched, t, landing: { lat: r.flight.landing.lat, lon: r.flight.landing.lon } };
    await store.set(key, JSON.stringify(out), 7 * 24 * 3600);
    return json(200, out);
  } catch (err) {
    return errorResponse(err);
  }
}
