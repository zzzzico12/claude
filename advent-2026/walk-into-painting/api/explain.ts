// POST /api/explain  { painting, x, y, px, py, image }  押したところの解説（AI）
// image：押したところのまわりを切り出した JPEG（base64、448px）。同じ作品の同じあたり（絵を 12×12 に分けたマス）は使い回す
import { dailyLimit, getStore } from "@advent/store";
import { explain, findPainting } from "../lib/explain.js";
import { errorResponse, HttpError, json } from "../lib/http.js";

const DAILY_LIMIT = 10; // 全体で1日10回
const PER_IP_LIMIT = 3;
const GRID = 12;

export async function POST(request: Request): Promise<Response> {
  try {
    let b: { painting?: unknown; x?: unknown; y?: unknown; px?: unknown; py?: unknown; image?: unknown };
    try {
      b = await request.json();
    } catch {
      throw new HttpError(400, "JSON で送ってください");
    }
    const p = findPainting(b.painting);
    const x = Number(b.x),
      y = Number(b.y);
    const px = Math.max(0, Math.min(100, Math.round(Number(b.px) || 50))),
      py = Math.max(0, Math.min(100, Math.round(Number(b.py) || 50)));
    const image = typeof b.image === "string" ? b.image : "";
    if (!p) throw new HttpError(400, "作品がありません");
    if (!(x >= 0 && x <= 1 && y >= 0 && y <= 1)) throw new HttpError(400, "押した場所（x・y は 0〜1）を入れてください");
    // JPEG（/9j/ で始まる base64）で、大きすぎないもの
    if (!image.startsWith("/9j/") || image.length > 400_000) throw new HttpError(400, "画像が正しくありません");

    const store = getStore();
    const cell = `${Math.min(GRID - 1, Math.floor(x * GRID))}-${Math.min(GRID - 1, Math.floor(y * GRID))}`;
    const key = `walk-into-painting:explain:v1:${p.id}:${cell}`;
    const cached = await store.get(key);
    if (cached) return json(200, { ...JSON.parse(cached), cached: true });

    const ip = (request.headers.get("x-forwarded-for") ?? "local").split(",")[0].trim();
    const limited = await dailyLimit(store, { app: "walk-into-painting", ip, total: DAILY_LIMIT, perIp: PER_IP_LIMIT });
    if (limited) return json(429, { error: limited, code: "limit" });

    const r = await explain(p, { x, y, px, py }, image);
    const out = { text: r.text, unmatchedNumbers: r.unmatched, cell };
    await store.set(key, JSON.stringify(out), 7 * 24 * 3600);
    return json(200, out);
  } catch (err) {
    return errorResponse(err);
  }
}
