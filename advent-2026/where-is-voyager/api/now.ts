// GET /api/now：各探査機の、今の地球からの距離・太陽からの距離・電波が片道にかかる時間（JPL Horizons、1時間ごと）
import { errorResponse, json } from "../lib/http.js";
import { getNow } from "../lib/now.js";
import { ATTRIBUTION } from "../lib/sources.js";

export async function GET(): Promise<Response> {
  try {
    return json(200, { ...(await getNow()), attribution: ATTRIBUTION }, "public, max-age=300, s-maxage=600");
  } catch (err) {
    return errorResponse(err);
  }
}
