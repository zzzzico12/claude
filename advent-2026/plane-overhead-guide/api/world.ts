// GET /api/world  世界中の飛行機（地球儀用）。全員で使い回して2分ごとに取り直す
import { errorResponse, json } from "../lib/http.js";
import { ATTRIBUTION } from "../lib/sources.js";
import { world } from "../lib/world.js";

export async function GET(): Promise<Response> {
  try {
    return json(200, { ...(await world()), attribution: ATTRIBUTION }, "public, max-age=30, s-maxage=60");
  } catch (err) {
    return errorResponse(err);
  }
}
