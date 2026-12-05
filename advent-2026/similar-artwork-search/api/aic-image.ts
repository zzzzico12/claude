// GET /api/aic-image?id=<IIIF の画像 id>  シカゴ美術館の絵の画像（長い辺 400px）を中継する
// シカゴ美術館の IIIF は AIC-User-Agent ヘッダーがないと Cloudflare の確認ページ（403）を返し、ブラウザの <img> では表示できない。
// 応答は Vercel の配信網に1年キャッシュさせ、シカゴ美術館への取得は1枚につきほぼ1回にする
const UA = "advent-calendar-demo/similar-artwork-search (non-commercial; https://github.com/zzzzico12/claude)";

export async function GET(request: Request): Promise<Response> {
  const id = new URL(request.url).searchParams.get("id") ?? "";
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id)) return new Response("bad id", { status: 400 });
  const res = await fetch(`https://www.artic.edu/iiif/2/${id}/full/400,/0/default.jpg`, {
    headers: { "User-Agent": UA, "AIC-User-Agent": UA },
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok || !(res.headers.get("content-type") ?? "").startsWith("image/")) return new Response("not found", { status: 502, headers: { "Cache-Control": "no-store" } });
  return new Response(await res.arrayBuffer(), {
    headers: { "Content-Type": "image/jpeg", "Cache-Control": "public, max-age=86400, s-maxage=31536000, immutable" },
  });
}
