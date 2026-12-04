// POST /api/ask  { "question": "19時ごろ羽田を出た飛行機はどれ？", "lang": "ja", "near": { "lat": 35.5, "lon": 139.8 } }
// near（任意）：拡大して見ているところ。そのまわりは今の位置から、ほかは地球儀全体の位置（数時間前）から探す
// 全部の飛行機についての質問。AI が条件に直し、コードが選び、AI が解説する。合った飛行機の icao24 を返す（画面で金色にする）
import { dailyLimit, getStore, hashKey } from "@advent/store";
import { errorResponse, HttpError, json } from "../lib/http.js";
import { cellOf } from "../lib/live.js";
import { ask, type Lang } from "../lib/query.js";

const DAILY_LIMIT = 10; // 全体で1日10回
const PER_IP_LIMIT = 3;
const CACHE_TTL = 120; // 見ているところの今の位置と同じ2分だけ使い回す

export async function POST(request: Request): Promise<Response> {
  try {
    let body: { question?: unknown; lang?: unknown; near?: { lat?: unknown; lon?: unknown } };
    try {
      body = await request.json();
    } catch {
      throw new HttpError(400, "JSON で送ってください");
    }
    const lang: Lang = body.lang === "en" ? "en" : "ja";
    const question = typeof body.question === "string" ? body.question.trim() : "";
    if (!question || question.length > 300) throw new HttpError(400, lang === "ja" ? "question に300字以内の質問を入れてください" : "Put a question of up to 300 characters in question");

    const nl = Number(body.near?.lat),
      no = Number(body.near?.lon);
    const near = Number.isFinite(nl) && Number.isFinite(no) && Math.abs(nl) <= 90 && Math.abs(no) <= 180 ? cellOf(nl, no) : null;

    const store = getStore();
    const key = `plane-overhead-guide:ask:v2:${await hashKey(JSON.stringify([question, lang, near]))}`;
    const cached = await store.get(key);
    if (cached) return json(200, { ...JSON.parse(cached), cached: true });

    const ip = (request.headers.get("x-forwarded-for") ?? "local").split(",")[0].trim();
    const limited = await dailyLimit(store, { app: "plane-overhead-guide", ip, total: DAILY_LIMIT, perIp: PER_IP_LIMIT });
    if (limited) return json(429, { error: limited, code: "limit" });

    const a = await ask(question, lang, near ? { lat: near[0], lon: near[1] } : undefined);
    await store.set(key, JSON.stringify(a), CACHE_TTL);
    return json(200, a);
  } catch (err) {
    return errorResponse(err);
  }
}
