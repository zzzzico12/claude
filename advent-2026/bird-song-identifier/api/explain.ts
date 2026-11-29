// POST /api/explain  { month, place, seconds, kept: [...], excluded: [...] }  聞き分けた結果の説明（AI）
import { dailyLimit, getStore, hashKey } from "@advent/store";
import { explain, ExplainInput } from "../lib/explain.js";
import { errorResponse, HttpError, json } from "../lib/http.js";

const DAILY_LIMIT = 10; // 全体で1日10回
const PER_IP_LIMIT = 3;

export async function POST(request: Request): Promise<Response> {
  try {
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      throw new HttpError(400, "JSON で送ってください");
    }
    const parsed = ExplainInput.safeParse(body);
    if (!parsed.success) throw new HttpError(400, "結果の形が正しくありません");
    const facts = parsed.data;

    const store = getStore();
    const key = `bird-song-identifier:explain:v1:${await hashKey(JSON.stringify(facts))}`;
    const cached = await store.get(key);
    if (cached) return json(200, { ...JSON.parse(cached), cached: true });

    const ip = (request.headers.get("x-forwarded-for") ?? "local").split(",")[0].trim();
    const limited = await dailyLimit(store, { app: "bird-song-identifier", ip, total: DAILY_LIMIT, perIp: PER_IP_LIMIT });
    if (limited) return json(429, { error: limited, code: "limit" });

    const r = await explain(facts);
    const out = { text: r.text, unmatchedNumbers: r.unmatched };
    await store.set(key, JSON.stringify(out), 24 * 3600);
    return json(200, out);
  } catch (err) {
    return errorResponse(err);
  }
}
