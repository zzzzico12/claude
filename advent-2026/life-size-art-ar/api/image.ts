// GET /api/image?u=<画像の URL>
// 美術館・Wikimedia Commons の画像を中継する（一覧の画像の一部に使う。ブラウザから読める形〔CORS〕で返す）。
// 許可した配信元だけ（lib/fetch-image.ts）。配信網に 1 年キャッシュ
import { fetchImage } from "../lib/fetch-image.js";
import { errorResponse } from "../lib/http.js";

export async function GET(request: Request): Promise<Response> {
  try {
    const { bytes, type } = await fetchImage(new URL(request.url).searchParams.get("u") ?? "");
    return new Response(bytes, {
      headers: { "Content-Type": type, "Cache-Control": "public, max-age=86400, s-maxage=31536000, immutable", "Access-Control-Allow-Origin": "*" },
    });
  } catch (err) {
    return errorResponse(err);
  }
}
