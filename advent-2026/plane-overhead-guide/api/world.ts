// GET /api/world  世界中の飛行機（地球儀用）。経路（出発地・行き先）と、16分前までの軌跡つき。全員で使い回して2分ごとに取り直す
import { errorResponse } from "../lib/http.js";
import { ATTRIBUTION } from "../lib/sources.js";
import { world } from "../lib/world.js";

export async function GET(): Promise<Response> {
  try {
    // 大きい（約1MB）ので、ほかの API と違って字下げせずに返す
    return new Response(JSON.stringify({ ...(await world()), attribution: ATTRIBUTION }), {
      headers: { "Content-Type": "application/json; charset=utf-8", "Access-Control-Allow-Origin": "*", "Cache-Control": "public, max-age=30, s-maxage=60" },
    });
  } catch (err) {
    return errorResponse(err);
  }
}
