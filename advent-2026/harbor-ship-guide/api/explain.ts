// POST /api/explain  { "mmsi": 230987000, "place": { "lat": 60.167, "lon": 24.953, "name": "ヘルシンキ（マーケット広場）" } }
// 押した船のことを AI が説明する（その船のデータだけを使う。数字は照合）
// 全体で1日10回・1人3回。同じ船・同じ届け出・同じ行き先・同じ場所は30分使い回す
import { dailyLimit, getStore, hashKey } from "@advent/store";
import { explainShip } from "../lib/ai.js";
import { errorResponse, HttpError, json } from "../lib/http.js";
import { allShips } from "../lib/ships.js";
import { viewpoint } from "../lib/viewpoint.js";

export async function POST(request: Request): Promise<Response> {
  try {
    let b: { mmsi?: unknown; place?: unknown };
    try {
      b = await request.json();
    } catch {
      throw new HttpError(400, "JSON で送ってください");
    }
    const mmsi = Number(b.mmsi);
    if (!Number.isInteger(mmsi) || mmsi < 1e8 || mmsi > 999_999_999) throw new HttpError(400, "mmsi に船の番号（9桁）を入れてください");
    const vp = viewpoint(b.place);
    const s = (await allShips()).ships.find((x) => x.mmsi === mmsi);
    if (!s) throw new HttpError(404, "その船は今見つかりません（位置が古くなったのかもしれません）");
    const store = getStore();
    const key = `harbor-ship-guide:explain:v1:${await hashKey(JSON.stringify([mmsi, s.call?.id, s.call?.state, s.destRaw, s.nav, vp.name]))}`;
    const cached = await store.get(key);
    if (cached) return json(200, { ...JSON.parse(cached), cached: true });
    const ip = (request.headers.get("x-forwarded-for") ?? "local").split(",")[0].trim();
    const limited = await dailyLimit(store, { app: "harbor-ship-guide:explain", ip, total: 10, perIp: 3 });
    if (limited) return json(429, { error: limited, code: "limit" });
    const r = await explainShip(mmsi, vp);
    const out = { text: r.text, unmatchedNumbers: r.unmatched };
    await store.set(key, JSON.stringify(out), 1800);
    return json(200, out);
  } catch (err) {
    return errorResponse(err);
  }
}
