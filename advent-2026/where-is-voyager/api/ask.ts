// POST /api/ask  { "question": "ボイジャー1号まで電波はどれくらいで届く？", "craft": "voyager1", "lang": "ja" }
import { dailyLimit, getStore, hashKey } from "@advent/store";
import { answer, findCraft, type Lang } from "../lib/ask.js";
import { errorResponse, HttpError, json } from "../lib/http.js";
import { getNow } from "../lib/now.js";

const DAILY_LIMIT = 10; // 全体で1日10回
const PER_IP_LIMIT = 3;
const CACHE_TTL = 24 * 60 * 60; // 同じ日の同じ質問は使い回す（距離は1日で少しずつ変わる）

export async function POST(request: Request): Promise<Response> {
  try {
    let body: { question?: unknown; craft?: unknown; lang?: unknown };
    try {
      body = await request.json();
    } catch {
      throw new HttpError(400, "JSON で送ってください");
    }
    const lang: Lang = body.lang === "en" ? "en" : "ja";
    const question = typeof body.question === "string" ? body.question.trim() : "";
    if (!question || question.length > 300) throw new HttpError(400, lang === "ja" ? "question に300字以内の質問を入れてください" : "Put a question of up to 300 characters in question");
    const craft = findCraft(body.craft);
    if (!craft) throw new HttpError(400, lang === "ja" ? "craft に探査機（voyager1 など）を入れてください" : "Set craft (e.g. voyager1)");

    const store = getStore();
    const key = `where-is-voyager:ask:${await hashKey(JSON.stringify([question, craft.key, lang, new Date().toISOString().slice(0, 10)]))}`;
    const cached = await store.get(key);
    if (cached) return json(200, { ...JSON.parse(cached), cached: true });

    const ip = (request.headers.get("x-forwarded-for") ?? "local").split(",")[0].trim();
    const limited = await dailyLimit(store, { app: "where-is-voyager", ip, total: DAILY_LIMIT, perIp: PER_IP_LIMIT });
    if (limited) return json(429, { error: limited, code: "limit" });

    const a = await answer(question, craft, await getNow(), lang);
    const out = { craft: craft.key, question, answer: a.text, unmatchedNumbers: a.unmatched, createdAt: new Date().toISOString() };
    await store.set(key, JSON.stringify(out), CACHE_TTL);
    return json(200, out);
  } catch (err) {
    return errorResponse(err);
  }
}
