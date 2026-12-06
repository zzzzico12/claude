// POST /api/story  { "lat": 40.741, "lon": -73.99, "year": 1911, "map": "Manhattan, V. 5, Plate No. 12" }
// 地図の中心の近くの Wikipedia 記事から、「地図の年ごろ、ここに何があったか」を AI が語る
// 全体で 1 日 40 回・1 人 10 回。同じ場所（約 100 m）・同じ年は使い回す
import { dailyLimit, getStore, hashKey } from "@advent/store";
import { errorResponse, HttpError, json } from "../lib/http.js";
import { tellStory } from "../lib/story.js";
import { nearby } from "../lib/wiki.js";

export async function POST(request: Request): Promise<Response> {
  try {
    let b: { lat?: unknown; lon?: unknown; year?: unknown; map?: unknown };
    try {
      b = await request.json();
    } catch {
      throw new HttpError(400, "JSON で送ってください");
    }
    // 地図の中心は約 100 m にそろえて使い回す
    const lat = Math.round(Number(b.lat) * 1000) / 1000,
      lon = Math.round(Number(b.lon) * 1000) / 1000,
      year = Math.round(Number(b.year));
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 85 || Math.abs(lon) > 180) throw new HttpError(400, "lat・lon を入れてください");
    if (!Number.isFinite(year) || year < 1600 || year > 2000) throw new HttpError(400, "year は 1600〜2000 で入れてください");
    const map = typeof b.map === "string" ? b.map.slice(0, 200) : "";

    const store = getStore();
    const key = `old-map-walk:story:v1:${await hashKey(JSON.stringify([lat, lon, year]))}`;
    const cached = await store.get(key);
    if (cached) return json(200, { ...JSON.parse(cached), cached: true });
    const ip = (request.headers.get("x-forwarded-for") ?? "local").split(",")[0].trim();
    const limited = await dailyLimit(store, { app: "old-map-walk", ip, total: 40, perIp: 10 });
    if (limited) return json(429, { error: limited, code: "limit" });

    const places = await nearby(lat, lon);
    const r = await tellStory(places, year, map);
    const out = {
      year,
      headline: r.story.headline,
      sentences: r.story.sentences.map((s, i) => ({ ...s, quoteOk: s.source ? !r.badQuotes.includes(i) : null })),
      sources: r.materials.map((m) => ({ id: m.id, title: m.title, titleJa: m.titleJa, url: m.url, dist: m.dist, status: m.status, built: m.built, gone: m.gone })),
      unmatchedNumbers: r.unmatchedNumbers,
    };
    await store.set(key, JSON.stringify(out), 30 * 24 * 3600);
    return json(200, out);
  } catch (err) {
    if (err instanceof Error && err.message.startsWith("近くに使える")) return json(404, { error: err.message });
    return errorResponse(err);
  }
}
