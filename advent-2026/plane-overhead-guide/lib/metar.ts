// 空港の天気：NOAA Aviation Weather Center の METAR（空港で実際に観測した天気。米国政府の作成物で著作権なし）
// https://aviationweather.gov/data/api/ 。1分に100回まで。同じ空港は10分保存する
import { getStore } from "@advent/store";
import { UA } from "./route.js";

const TTL = 10 * 60;

export interface Metar {
  icao: string;
  /** 観測した時刻（UTC） */
  time: string;
  tempC: number | null;
  /** 風向（度。風が吹いてくる向き）。風が弱く向きが定まらないときは null */
  windDir: number | null;
  /** 風速（m/s。METAR はノットなので換算） */
  windMs: number | null;
  /** 雲の量：CLR・FEW・SCT・BKN・OVC */
  cover: string | null;
  /** 雨・雪などの現象（RA・SN・TS など） */
  wx: string | null;
  /** 見通し（km）。10 km 以上は 10 */
  visKm: number | null;
  raw: string;
}

export async function metarOf(icao: string): Promise<Metar | null> {
  const store = getStore();
  const key = `plane-overhead-guide:metar:v2:${icao}`;
  const cached = await store.get(key);
  if (cached != null) return cached ? (JSON.parse(cached) as Metar) : null;
  // 3時間ぶんを取り、いちばん新しい観測を使う（同時に2回聞いたとき、片方に5時間前の観測が返ってきたことがあった）
  const res = await fetch(`https://aviationweather.gov/api/data/metar?ids=${icao}&format=json&hours=3`, { headers: { "User-Agent": UA } });
  // 204：その空港の METAR がない（小さな空港など）
  const rows = res.status === 200 ? ((await res.json()) as Record<string, unknown>[]) : [];
  const r = rows.sort((a, b) => Number(b.obsTime ?? 0) - Number(a.obsTime ?? 0))[0];
  const out: Metar | null = r
    ? {
        icao,
        time: String(r.reportTime ?? ""),
        tempC: typeof r.temp === "number" ? r.temp : null,
        windDir: typeof r.wdir === "number" ? r.wdir : null,
        windMs: typeof r.wspd === "number" ? Math.round(r.wspd * 0.5144 * 10) / 10 : null,
        cover: typeof r.cover === "string" ? r.cover : null,
        wx: typeof r.wxString === "string" ? r.wxString : null,
        // visib は法定マイル（"6+" は 6 マイル以上 ≒ 10 km 以上）
        visKm: typeof r.visib === "number" ? Math.min(10, Math.round(r.visib * 1.609 * 10) / 10) : r.visib === "6+" ? 10 : null,
        raw: String(r.rawOb ?? ""),
      }
    : null;
  await store.set(key, out ? JSON.stringify(out) : "", TTL);
  return out;
}

export { weatherWord } from "./weather-word.js";
