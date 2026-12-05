// GET /api/ships  フィンランドの海の今の船（Digitraffic。CC BY 4.0）
// 位置が2時間より新しい船だけ。港の名前（日本語）と、船の行き先を港のコードに直したものを付ける
// 配信網に30秒キャッシュして、見ている人どうしで使い回す（Digitraffic に人数分の問い合わせをしない）
import { errorResponse } from "../lib/http.js";
import { allShips, portsFor } from "../lib/ships.js";

export async function GET(): Promise<Response> {
  try {
    const { ships, time } = await allShips();
    // 船が多い（800隻ほど）ので、字下げなしで送る
    return new Response(JSON.stringify({ time, ships, ports: portsFor(ships) }), {
      headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "public, max-age=15, s-maxage=30, stale-while-revalidate=60" },
    });
  } catch (err) {
    return errorResponse(err);
  }
}
