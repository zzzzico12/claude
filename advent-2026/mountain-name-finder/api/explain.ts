// POST /api/explain  { "lat": 35.71, "lon": 139.81, "eye": 450, "name": "東京スカイツリー（天望回廊）", "frame": { "az": 250, "hfov": 20 } }
// 見えている景色の解説。見える山はサーバーで標高データから計算し直す。全体で1日10回・1人3回。同じ場所（約1 km）・目の高さ・写真の向きは30日使い回す
import { dailyLimit, getStore, hashKey } from "@advent/store";
import { explainView } from "../lib/explain.js";
import { errorResponse, HttpError, json } from "../lib/http.js";

export async function POST(request: Request): Promise<Response> {
  try {
    let b: { lat?: unknown; lon?: unknown; eye?: unknown; name?: unknown; frame?: { az?: unknown; hfov?: unknown } | null };
    try {
      b = await request.json();
    } catch {
      throw new HttpError(400, "JSON で送ってください");
    }
    const lat = Number(b.lat),
      lon = Number(b.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) throw new HttpError(400, "lat・lon を入れてください");
    const eye = Math.max(0, Math.min(700, Number(b.eye) || 2));
    const name = typeof b.name === "string" ? b.name.slice(0, 40) : "選んだ場所";
    const fa = Number(b.frame?.az),
      fh = Number(b.frame?.hfov);
    const frame = b.frame && Number.isFinite(fa) && Number.isFinite(fh) && fh > 1 && fh < 120 ? { az: ((fa % 360) + 360) % 360, hfov: fh } : null;

    const store = getStore();
    const key = `mountain-name-finder:explain:v1:${await hashKey(JSON.stringify([lat.toFixed(2), lon.toFixed(2), Math.round(eye / 10), name, frame && [Math.round(frame.az / 5), Math.round(frame.hfov / 5)]]))}`;
    const cached = await store.get(key);
    if (cached) return json(200, { ...JSON.parse(cached), cached: true });
    const ip = (request.headers.get("x-forwarded-for") ?? "local").split(",")[0].trim();
    const limited = await dailyLimit(store, { app: "mountain-name-finder", ip, total: 10, perIp: 3 });
    if (limited) return json(429, { error: limited, code: "limit" });
    const r = await explainView(lat, lon, eye, name, frame);
    const out = { text: r.text, unmatchedNumbers: r.unmatched };
    await store.set(key, JSON.stringify(out), 30 * 24 * 3600);
    return json(200, out);
  } catch (err) {
    return errorResponse(err);
  }
}
