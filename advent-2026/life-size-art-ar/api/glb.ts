// GET /model/<幅 cm>/<高さ cm>/<画像の URL を base64url>.glb（vercel.json で /api/glb?w=&h=&b= に）
// 絵の 3D モデル（GLB、実寸）を返す。画面の 3D と、Android の AR（Scene Viewer。URL のモデルしか開けない）・iPhone の AR で使う。
// URL に ? を付けないのは、model-viewer がモデルの URL の ?… を Scene Viewer への指示に混ぜて渡し、Scene Viewer が開けなくなるため
// 画像は許可した配信元だけ（lib/fetch-image.ts）。同じ URL は同じモデルなので、配信網に 1 年キャッシュ
import { fetchImage } from "../lib/fetch-image.js";
import { buildPaintingGlb } from "../lib/glb.js";
import { HttpError, errorResponse } from "../lib/http.js";

export async function GET(request: Request): Promise<Response> {
  try {
    const q = new URL(request.url).searchParams;
    const w = Number(q.get("w")),
      h = Number(q.get("h"));
    // 寸法は 1 cm 〜 20 m のあいだだけ
    if (!(w >= 1 && w <= 2000 && h >= 1 && h <= 2000)) throw new HttpError(400, "w・h に幅と高さ（cm）を入れてください");
    // 画像の URL は base64url（/model/… の形）か、そのまま（u=）
    const b = q.get("b");
    const u = b ? Buffer.from(b, "base64url").toString("utf8") : (q.get("u") ?? "");
    const { bytes, type } = await fetchImage(u);
    const mime = type.includes("png") ? "image/png" : type.includes("jpeg") || type.includes("jpg") ? "image/jpeg" : null;
    if (!mime) throw new HttpError(502, `この形式の画像は使えません（${type}）`);
    const glb = buildPaintingGlb(w, h, { bytes: new Uint8Array(bytes), mime });
    return new Response(glb.buffer as ArrayBuffer, {
      headers: { "Content-Type": "model/gltf-binary", "Cache-Control": "public, max-age=86400, s-maxage=31536000, immutable", "Access-Control-Allow-Origin": "*" },
    });
  } catch (err) {
    return errorResponse(err);
  }
}
