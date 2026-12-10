// POST /api/ask  { "question": "タリンへ行く船は？", "place": { "lat": 60.167, "lon": 24.953, "name": "ヘルシンキ（マーケット広場）", "port": "FIHEL" } }
// 質問で船を探す。AI が条件に直し、コードが選び、AI が説明する。合った船の MMSI を返す（画面で金色にする）
// 全体で1日10回・1人3回。同じ質問・同じ場所は2分使い回す（船は動くので短く）
import { dailyLimit, getStore, hashKey } from "@advent/store";
import { ask } from "../lib/ai.js";
import { errorResponse, HttpError, json } from "../lib/http.js";
import { viewpoint } from "../lib/viewpoint.js";

export async function POST(request: Request): Promise<Response> {
  try {
    let b: { question?: unknown; place?: unknown };
    try {
      b = await request.json();
    } catch {
      throw new HttpError(400, "JSON で送ってください");
    }
    const question = typeof b.question === "string" ? b.question.trim() : "";
    if (!question || question.length > 200) throw new HttpError(400, "question に200字以内の質問を入れてください");
    const vp = viewpoint(b.place);
    const store = getStore();
    const key = `harbor-ship-guide:ask:v2:${await hashKey(JSON.stringify([question, vp.lat.toFixed(2), vp.lon.toFixed(2), vp.port]))}`;
    const cached = await store.get(key);
    if (cached) return json(200, { ...JSON.parse(cached), cached: true });
    const ip = (request.headers.get("x-forwarded-for") ?? "local").split(",")[0].trim();
    const limited = await dailyLimit(store, { app: "harbor-ship-guide:ask", ip, total: 10, perIp: 3 });
    if (limited) return json(429, { error: limited, code: "limit" });
    const a = await ask(question, vp);
    await store.set(key, JSON.stringify(a), 120);
    return json(200, a);
  } catch (err) {
    return errorResponse(err);
  }
}
