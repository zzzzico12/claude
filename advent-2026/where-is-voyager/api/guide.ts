// GET /api/guide?craft=voyager1&lang=ja  選んだ探査機の解説（AI）。探査機・言語ごとに1日1回だけ作って使い回す
import { dailyLimit, getStore } from "@advent/store";
import { findCraft, type Lang } from "../lib/ask.js";
import { writeGuide } from "../lib/guide.js";
import { errorResponse, HttpError, json } from "../lib/http.js";
import { getNow } from "../lib/now.js";

const TTL = 26 * 60 * 60;
// 作るのは 5機 × 2言語 = 1日10回のはず。失敗して作り直す分を見て、全体で1日20回まで
const DAILY_LIMIT = 20;

export async function GET(request: Request): Promise<Response> {
  try {
    const q = new URL(request.url).searchParams;
    const lang: Lang = q.get("lang") === "en" ? "en" : "ja";
    const craft = findCraft(q.get("craft"));
    if (!craft) throw new HttpError(400, lang === "ja" ? "craft に探査機（voyager1 など）を入れてください" : "Set craft (e.g. voyager1)");

    const store = getStore();
    const key = `where-is-voyager:guide:v5:${craft.key}:${lang}:${new Date().toISOString().slice(0, 10)}`;
    const cached = await store.get(key);
    if (cached) return json(200, { ...JSON.parse(cached), cached: true });

    // 解説はみんなで使い回すので、1人あたりではなく全体だけで数える
    const limited = await dailyLimit(store, { app: "where-is-voyager-guide", ip: "shared", total: DAILY_LIMIT, perIp: DAILY_LIMIT });
    if (limited) return json(429, { error: limited, code: "limit" });

    const now = await getNow();
    const { guide, unmatched } = await writeGuide(craft, now, lang);
    const out = { craft: craft.key, lang, ...guide, unmatchedNumbers: unmatched, asOf: now.at, createdAt: new Date().toISOString() };
    await store.set(key, JSON.stringify(out), TTL);
    return json(200, out);
  } catch (err) {
    return errorResponse(err);
  }
}
