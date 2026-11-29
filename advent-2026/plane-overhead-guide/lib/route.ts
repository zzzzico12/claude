// 便名 → 経路（出発地・行き先）。Virtual Radar Server の standing-data（CC0、https://github.com/vradarserver/standing-data）
// 航空会社ごとの CSV（routes/schema-01/<頭文字>/<航空会社>-all.csv）を、必要になったときだけ取って保存する
// 行の例：ANA21,ANA,21,ANA,RJTT-RJOO。経由地があると RJTT-RJOO-ROAH のように3つ以上
import { getStore } from "@advent/store";
import { AIRPORTS } from "./tables.gen.js";
import { offRoute } from "./geo.js";

export const UA = "advent-calendar-demo/plane-overhead-guide (non-commercial; https://github.com/zzzzico12/claude)";
const BASE = "https://raw.githubusercontent.com/vradarserver/standing-data/main/routes/schema-01";
const TTL = 24 * 60 * 60;

const memory = new Map<string, Promise<Map<string, string[]>>>();

/** 航空会社の経路の表（便名 → 空港の並び）。1日保存（同じ関数の中ではメモリにも） */
function airlineRoutes(code: string): Promise<Map<string, string[]>> {
  if (!memory.has(code))
    memory.set(
      code,
      (async () => {
        const store = getStore();
        const key = `plane-overhead-guide:routes:v1:${code}`;
        let csv = await store.get(key);
        if (csv == null) {
          const res = await fetch(`${BASE}/${code[0]}/${code}-all.csv`, { headers: { "User-Agent": UA } });
          // 載っていない航空会社は 404。空で保存して、何度も聞かない
          csv = res.ok ? await res.text() : "";
          await store.set(key, csv, TTL);
        }
        const m = new Map<string, string[]>();
        for (const line of csv.split(/\r?\n/).slice(1)) {
          const c = line.split(",");
          if (c.length >= 5 && c[4]) m.set(c[0], c[4].split("-"));
        }
        return m;
      })().catch((err) => {
        memory.delete(code);
        throw err;
      }),
    );
  return memory.get(code)!;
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
export async function routeOf(callsign: string, lat: number, lon: number): Promise<Route | null> {
  const cs = callsign.trim().toUpperCase();
  const m = cs.match(/^([A-Z]{3})\d/);
  if (!m) return null;
  const airports = (await airlineRoutes(m[1])).get(cs);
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
