// POST /api/chat  { "character": "holmes", "question": "RACHE の意味は？", "history": [{ "q": "...", "a": "..." }] }
// character は人物の番号（作品はそこから決まる）
// 登場人物として、本文の断片だけを根拠に答える。全体で1日30回・1人10回。会話の続きでない同じ質問は30日使い回す
import { dailyLimit, getStore, hashKey } from "@advent/store";
import { chat, type Turn } from "../lib/chat.js";
import { findCharacter } from "../lib/works.js";
import { errorResponse, HttpError, json } from "../lib/http.js";
import { embed } from "../lib/voyage.js";

export async function POST(request: Request): Promise<Response> {
  try {
    let b: { character?: unknown; question?: unknown; history?: unknown };
    try {
      b = await request.json();
    } catch {
      throw new HttpError(400, "JSON で送ってください");
    }
    const found = findCharacter(String(b.character ?? ""));
    if (!found) throw new HttpError(400, "character がちがいます");
    const { work, ch } = found;
    const question = typeof b.question === "string" ? b.question.trim().slice(0, 300) : "";
    if (!question) throw new HttpError(400, "質問を入れてください");
    const history: Turn[] = Array.isArray(b.history)
      ? b.history
          .slice(-4)
          .filter((t): t is Turn => !!t && typeof t.q === "string" && typeof t.a === "string")
          .map((t) => ({ q: t.q.slice(0, 300), a: t.a.slice(0, 1200) }))
      : [];

    const store = getStore();
    const key = history.length ? null : `classic-character-chat:chat:v1:${await hashKey(`${work.key}|${ch.key}|${question}`)}`;
    if (key) {
      const cached = await store.get(key);
      if (cached) return json(200, { ...JSON.parse(cached), cached: true });
    }
    const ip = (request.headers.get("x-forwarded-for") ?? "local").split(",")[0].trim();
    const limited = await dailyLimit(store, { app: "classic-character-chat", ip, total: 30, perIp: 10 });
    if (limited) return json(429, { error: limited, code: "limit" });
    const a = await chat(work, ch, question, history, {
      // 質問のベクトル：Voyage は無料の範囲で 1 分に 3 回。待たずに、混んでいれば言葉の一致だけで探す
      embedQuery: async (q) => (process.env.VOYAGE_API_KEY ? (await embed([q], "query", { maxWaitMs: 0, retries: 0 }))[0] : null),
    });
    if (key) await store.set(key, JSON.stringify(a), 30 * 24 * 3600);
    return json(200, a);
  } catch (err) {
    return errorResponse(err);
  }
}
