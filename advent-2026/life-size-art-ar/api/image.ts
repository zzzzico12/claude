// GET /api/image?u=<画像の URL>
// 美術館・Wikimedia Commons の画像を中継する（3D モデルの絵に使うため、ブラウザから読める形〔CORS〕で返す）。
// 許可した配信元だけ。シカゴ美術館は AIC-User-Agent がないと断られる。配信網に 1 年キャッシュ
import { HttpError, errorResponse } from "../lib/http.js";

const UA = "advent-2026/life-size-art-ar (https://github.com/zzzzico12/claude)";
const ALLOW = ["www.artic.edu", "images.metmuseum.org", "openaccess-cdn.clevelandart.org", "iiif.micr.io", "commons.wikimedia.org", "upload.wikimedia.org", "thumb.wikimedia.org"];
const MAX = 15 * 1024 * 1024;

export async function GET(request: Request): Promise<Response> {
  try {
    const raw = new URL(request.url).searchParams.get("u") ?? "";
    let u: URL;
    try {
      u = new URL(raw);
    } catch {
      throw new HttpError(400, "u に画像の URL を入れてください");
    }
    if (u.protocol !== "https:" || !ALLOW.includes(u.hostname)) throw new HttpError(400, "この配信元の画像は中継しません");
    const res = await fetch(u, { headers: { "User-Agent": UA, "AIC-User-Agent": UA }, redirect: "follow" });
    // 転送先も許可した配信元か（Commons の Special:FilePath は upload.wikimedia.org へ転送する）
    if (!ALLOW.includes(new URL(res.url).hostname)) throw new HttpError(400, "この配信元の画像は中継しません");
    if (!res.ok) throw new HttpError(502, `画像を取れませんでした（${res.status}）`);
    const type = res.headers.get("content-type") ?? "";
    if (!type.startsWith("image/")) throw new HttpError(502, "画像ではありませんでした");
    const buf = await res.arrayBuffer();
    if (buf.byteLength > MAX) throw new HttpError(502, "画像が大きすぎます");
    return new Response(buf, {
      headers: { "Content-Type": type, "Cache-Control": "public, max-age=86400, s-maxage=31536000, immutable", "Access-Control-Allow-Origin": "*" },
    });
  } catch (err) {
    return errorResponse(err);
  }
}
