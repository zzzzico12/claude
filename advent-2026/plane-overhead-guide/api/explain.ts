// POST /api/explain  { "icao24": "86222e", "lang": "ja" }  地球儀で押した飛行機の解説（AI）
// 飛行機の情報は画面から受け取らず、サーバーで世界の一覧から取り直す（数字を画面から渡さない）
import { dailyLimit, getStore } from "@advent/store";
import { explain, type Lang } from "../lib/explain.js";
import { flightOf } from "../lib/flight.js";
import { errorResponse, HttpError, json } from "../lib/http.js";

const DAILY_LIMIT = 10; // 全体で1日10回
const PER_IP_LIMIT = 3;
const CACHE_TTL = 10 * 60; // 同じ飛行機は10分使い回す（位置は動くが、便・機種・行き先は変わらない）

export async function POST(request: Request): Promise<Response> {
  try {
    let body: { icao24?: unknown; lang?: unknown };
    try {
      body = await request.json();
    } catch {
      throw new HttpError(400, "JSON で送ってください");
    }
    const lang: Lang = body.lang === "en" ? "en" : "ja";
    const icao24 = typeof body.icao24 === "string" && /^[0-9a-f]{6}$/i.test(body.icao24) ? body.icao24.toLowerCase() : null;
    if (!icao24) throw new HttpError(400, lang === "ja" ? "icao24 を入れてください" : "Set icao24");

    const store = getStore();
    const key = `plane-overhead-guide:explain:v2:${icao24}:${lang}`;
    const cached = await store.get(key);
    if (cached) return json(200, { ...JSON.parse(cached), cached: true });

    const f = await flightOf(icao24);
    if (!f) throw new HttpError(404, lang === "ja" ? "その飛行機は、もう一覧にいません" : "That airplane is no longer in the list");

    const ip = (request.headers.get("x-forwarded-for") ?? "local").split(",")[0].trim();
    const limited = await dailyLimit(store, { app: "plane-overhead-guide", ip, total: DAILY_LIMIT, perIp: PER_IP_LIMIT });
    if (limited) return json(429, { error: limited, code: "limit" });

    const a = await explain(f, lang);
    const out = { icao24, callsign: f.callsign, text: a.text, unmatchedNumbers: a.unmatched, createdAt: new Date().toISOString() };
    await store.set(key, JSON.stringify(out), CACHE_TTL);
    return json(200, out);
  } catch (err) {
    return errorResponse(err);
  }
}
