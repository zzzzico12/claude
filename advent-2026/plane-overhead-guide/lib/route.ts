// 便名 → 経路（出発地・行き先）。Virtual Radar Server の standing-data（CC0、https://github.com/vradarserver/standing-data）
// ビルドのときに作る lib/routes.tsv.gz（63万便）を読む。行の例：ANA21\tRJTT-RJOO。経由地があると RJTT-RJOO-ROAH のように3つ以上
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { offRoute } from "./geo.js";
import { AIRPORTS } from "./tables.gen.js";

export const UA = "advent-calendar-demo/plane-overhead-guide (non-commercial; https://github.com/zzzzico12/claude)";

let table: Map<string, string> | null = null;
function load() {
  if (table) return table;
  table = new Map();
  const text = gunzipSync(readFileSync(new URL("./routes.tsv.gz", import.meta.url))).toString("utf8");
  for (const line of text.split("\n")) {
    const i = line.indexOf("\t");
    if (i > 0) table.set(line.slice(0, i), line.slice(i + 1));
  }
  return table;
}

export interface Route {
  /** 空港の ICAO コードの並び（経由地を含む） */
  airports: string[];
  /** 今飛んでいる区間 */
  from: string;
  to: string;
  /** 今の位置が、その区間のまっすぐな航路から何 km 離れているか（大きいと、経路のデータが古い・違うかもしれない） */
  offKm: number | null;
}

/** 便名（ANA21 など。空白は除く）と今の位置から、経路と今の区間を出す */
export function routeOfSync(callsign: string, lat: number, lon: number): Route | null {
  const cs = callsign.trim().toUpperCase();
  if (!/^[A-Z]{3}\d/.test(cs)) return null;
  const airports = load().get(cs)?.split("-");
  if (!airports || airports.length < 2) return null;
  // 経由地があるときは、今の位置に近い区間を選ぶ
  let best: Route | null = null;
  for (let i = 0; i < airports.length - 1; i++) {
    const a = AIRPORTS[airports[i]],
      b = AIRPORTS[airports[i + 1]];
    const off = a && b ? offRoute([a.lat, a.lon], [b.lat, b.lon], [lat, lon]).km : null;
    if (!best || (off != null && (best.offKm == null || off < best.offKm))) best = { airports, from: airports[i], to: airports[i + 1], offKm: off };
  }
  return best;
}

export async function routeOf(callsign: string, lat: number, lon: number): Promise<Route | null> {
  return routeOfSync(callsign, lat, lon);
}
