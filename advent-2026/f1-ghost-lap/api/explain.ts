// POST /api/explain  { "session": "2024-japan", "a": 1, "b": 11 }
// 2 人の最速ラップの差を AI が解説する。全体で 1 日 30 回・1 人 5 回。同じ組み合わせは使い回す
import { readFile } from "node:fs/promises";
import { dailyLimit, getStore } from "@advent/store";
import type { Session } from "../lib/compare.js";
import { explain } from "../lib/explain.js";
import { errorResponse, HttpError, json } from "../lib/http.js";

// 予選のデータは public/data にある（vercel.json の includeFiles で関数にも入れる）。
// Vercel では作業フォルダ（process.cwd()）がアプリのフォルダではないので、このファイルの場所から探す
async function loadSession(id: string): Promise<Session> {
  if (!/^[0-9]{4}-[a-z]+$/.test(id)) throw new HttpError(400, "予選の指定が正しくありません");
  try {
    return JSON.parse(await readFile(new URL(`../public/data/${id}.json`, import.meta.url), "utf8"));
  } catch {
    throw new HttpError(404, "その予選のデータはありません");
  }
}

export async function POST(request: Request): Promise<Response> {
  try {
    let body: { session?: unknown; a?: unknown; b?: unknown };
    try {
      body = await request.json();
    } catch {
      throw new HttpError(400, "JSON で送ってください");
    }
    const session = await loadSession(String(body.session ?? ""));
    const a = session.drivers.find((d) => d.num === Number(body.a));
    const b = session.drivers.find((d) => d.num === Number(body.b));
    if (!a || !b || a === b) throw new HttpError(400, "ちがう 2 人を選んでください");

    const store = getStore();
    const key = `f1-ghost-lap:explain:v2:${session.id}:${a.num}:${b.num}`;
    const cached = await store.get(key);
    if (cached) return json(200, { ...JSON.parse(cached), cached: true });
    const ip = (request.headers.get("x-forwarded-for") ?? "local").split(",")[0].trim();
    const limited = await dailyLimit(store, { app: "f1-ghost-lap", ip, total: 30, perIp: 5 });
    if (limited) return json(429, { error: limited, code: "limit" });
    // Vercel の制限時間（60 秒）を超えると JSON ではない応答になるので、50 秒で打ち切る
    const out = await Promise.race([
      explain(session, a, b),
      new Promise<never>((_, reject) => setTimeout(() => reject(new HttpError(504, "解説を作るのに時間がかかりすぎました。少し待ってから、もう一度押してください")), 50_000)),
    ]);
    await store.set(key, JSON.stringify(out), 30 * 24 * 3600);
    return json(200, out);
  } catch (err) {
    return errorResponse(err);
  }
}
