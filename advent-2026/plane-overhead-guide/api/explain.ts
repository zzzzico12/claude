// POST /api/explain  { "icao24": "86d266", "lat": 35.55, "lon": 139.78, "lang": "ja" }  押した飛行機の解説（AI）
// 飛行機の情報は画面から受け取らず、サーバーで OpenSky から取り直す（数字を画面から渡さない）
import { dailyLimit, getStore } from "@advent/store";
import { explain, type Lang } from "../lib/explain.js";
import { errorResponse, HttpError, json } from "../lib/http.js";
import { overhead } from "../lib/overhead.js";

const DAILY_LIMIT = 10; // 全体で1日10回
const PER_IP_LIMIT = 3;
const CACHE_TTL = 10 * 60; // 同じ飛行機は10分使い回す（位置は動くが、便・機種・行き先は変わらない）

export async function POST(request: Request): Promise<Response> {
  try {
    let body: { icao24?: unknown; lat?: unknown; lon?: unknown; lang?: unknown };
    try {
      body = await request.json();
    } catch {
      throw new HttpError(400, "JSON で送ってください");
    }
    const lang: Lang = body.lang === "en" ? "en" : "ja";
    const icao24 = typeof body.icao24 === "string" && /^[0-9a-f]{6}$/i.test(body.icao24) ? body.icao24.toLowerCase() : null;
    const lat = Number(body.lat),
      lon = Number(body.lon);
    if (!icao24 || !Number.isFinite(lat) || !Number.isFinite(lon)) throw new HttpError(400, lang === "ja" ? "icao24・lat・lon を入れてください" : "Set icao24, lat and lon");

    const store = getStore();
    const key = `plane-overhead-guide:explain:v1:${icao24}:${lang}`;
    const cached = await store.get(key);
    if (cached) return json(200, { ...JSON.parse(cached), cached: true });

    const { planes } = await overhead(Math.round(lat * 1000) / 1000, Math.round(lon * 1000) / 1000);
    const p = planes.find((x) => x.icao24 === icao24);
    if (!p) throw new HttpError(404, lang === "ja" ? "その飛行機は、もう半径10km の外に出たようです" : "That airplane has left the 10 km circle");

    const ip = (request.headers.get("x-forwarded-for") ?? "local").split(",")[0].trim();
    const limited = await dailyLimit(store, { app: "plane-overhead-guide", ip, total: DAILY_LIMIT, perIp: PER_IP_LIMIT });
    if (limited) return json(429, { error: limited, code: "limit" });

    const a = await explain(p, lang);
    const out = { icao24, callsign: p.callsign, text: a.text, unmatchedNumbers: a.unmatched, createdAt: new Date().toISOString() };
    await store.set(key, JSON.stringify(out), CACHE_TTL);
    return json(200, out);
  } catch (err) {
    return errorResponse(err);
  }
}
