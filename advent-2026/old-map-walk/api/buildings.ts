// GET /api/buildings?lat=40.741&lon=-73.99
// NYC の今の建物の外形・高さ・建った年（NYC Open Data の Building Footprints）を、約 200 m の升目ごとに返す
// NYC Open Data はときどき 503（一時的に使えない）を返すので、サーバーでやり直し、配信網に 1 週間キャッシュする
import { errorResponse, HttpError, json } from "../lib/http.js";

const UA = "advent-2026/old-map-walk (https://github.com/zzzzico12/claude)";
/** 升目の大きさ（度）と、1 升目で取る半径（m）。升目の中心から 300 m なら、升目の角（約 150 m）から 150 m 先まで入る */
export const GRID = 0.002;
const R = 300;

export async function GET(request: Request): Promise<Response> {
  try {
    const u = new URL(request.url);
    const lat = Number(u.searchParams.get("lat")),
      lon = Number(u.searchParams.get("lon"));
    // マンハッタンとそのまわりだけ
    if (!(lat > 40.6 && lat < 40.95 && lon > -74.1 && lon < -73.8)) throw new HttpError(400, "ニューヨークの lat・lon を入れてください");
    const glat = (Math.round(lat / GRID) * GRID).toFixed(3),
      glon = (Math.round(lon / GRID) * GRID).toFixed(3);
    const q = new URLSearchParams({
      $where: `within_circle(the_geom, ${glat}, ${glon}, ${R})`,
      $select: "the_geom,height_roof,construction_year,bin",
      $limit: "5000",
    });
    let rows: unknown = null,
      status = 0;
    for (let k = 0; k < 3; k++) {
      const r = await fetch(`https://data.cityofnewyork.us/resource/5zhs-2jue.json?${q}`, { headers: { "User-Agent": UA } });
      status = r.status;
      if (r.ok) {
        rows = await r.json();
        break;
      }
      await new Promise((res) => setTimeout(res, 1500 * (k + 1)));
    }
    if (!Array.isArray(rows)) return json(503, { error: `NYC Open Data が一時的に使えません（${status}）` }, "no-store");
    // 座標は 1e-6 度（約 10 cm）に丸めて軽く
    const r6 = (v: number) => Math.round(v * 1e6) / 1e6;
    const out = (rows as { the_geom?: { type: string; coordinates: unknown }; height_roof?: string; construction_year?: string; bin?: string }[]).flatMap((r) => {
      if (!r.the_geom) return [];
      const polys = (r.the_geom.type === "MultiPolygon" ? r.the_geom.coordinates : [r.the_geom.coordinates]) as number[][][][];
      return [
        {
          bin: r.bin ?? "",
          h: Number(r.height_roof ?? 0),
          y: r.construction_year ? Number(r.construction_year) : null,
          rings: polys.map((p) => p[0].map(([x, y]) => [r6(x), r6(y)])),
        },
      ];
    });
    // 数千棟になるので、字下げなしで返す
    return new Response(JSON.stringify({ lat: Number(glat), lon: Number(glon), r: R, buildings: out }), {
      headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "public, s-maxage=604800, stale-while-revalidate=2592000" },
    });
  } catch (err) {
    return errorResponse(err);
  }
}
