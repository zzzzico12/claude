// JPL Horizons API（https://ssd-api.jpl.nasa.gov/doc/horizons.html、キー不要。2026-11-29 に確認）
import { UA } from "./craft.js";

const API = "https://ssd.jpl.nasa.gov/api/horizons.api";

async function call(params: Record<string, string>): Promise<string> {
  const q = new URLSearchParams({ format: "json", OBJ_DATA: "'NO'", MAKE_EPHEM: "'YES'", CSV_FORMAT: "'YES'", ...params });
  const res = await fetch(`${API}?${q}`, { headers: { "User-Agent": UA } });
  if (!res.ok) throw new Error(`Horizons が HTTP ${res.status} を返しました`);
  const j = (await res.json()) as { result?: string; error?: string };
  if (j.error) throw new Error(`Horizons：${j.error}`);
  const r = j.result ?? "";
  const m = r.match(/\$\$SOE([\s\S]*?)\$\$EOE/);
  if (!m) throw new Error(`Horizons の結果が読めません：${r.replace(/\s+/g, " ").slice(0, 200)}`);
  return m[1];
}

const q = (s: string) => `'${s}'`;

/** 位置（au）。center は '500@10'（太陽）など。行は [時刻(ms), x, y, z]（黄道座標） */
export async function vectors(id: number | string, center: string, start: string, stop: string, step: string): Promise<[number, number, number, number][]> {
  const body = await call({
    COMMAND: q(String(id)),
    EPHEM_TYPE: q("VECTORS"),
    CENTER: q(center),
    START_TIME: q(start),
    STOP_TIME: q(stop),
    STEP_SIZE: q(step),
    VEC_TABLE: q("1"),
    REF_PLANE: q("ECLIPTIC"),
    OUT_UNITS: q("AU-D"),
  });
  return body
    .trim()
    .split("\n")
    .map((line) => line.split(",").map((x) => x.trim()))
    .filter((c) => c.length >= 5)
    .map((c) => [jdToMs(Number(c[0])), Number(c[2]), Number(c[3]), Number(c[4])]);
}

export interface Observed {
  /** 地球（中心）からの距離（km） */
  earthKm: number;
  /** 地球に近づく（-）・遠ざかる（+）速さ（km/s） */
  earthKmPerS: number;
  /** 太陽からの距離（km） */
  sunKm: number;
  /** 太陽から遠ざかる（+）・近づく（-）速さ（km/s） */
  sunKmPerS: number;
  /** 地球から見て、どの星座の方向にいるか（IAU の略号。例：Oph） */
  constellation: string;
  /** 電波（光）が片道にかかる時間（秒） */
  lightSec: number;
}

/** 地球の中心から見た距離と、片道の光の時間（Horizons の OBSERVER 表、19・20・21 の項目） */
export async function observe(id: number, at: Date): Promise<Observed> {
  const t = at.toISOString().slice(0, 16).replace("T", " ");
  const t2 = new Date(at.getTime() + 60_000).toISOString().slice(0, 16).replace("T", " ");
  const body = await call({
    COMMAND: q(String(id)),
    EPHEM_TYPE: q("OBSERVER"),
    CENTER: q("500@399"),
    START_TIME: q(t),
    STOP_TIME: q(t2),
    STEP_SIZE: q("1 m"),
    QUANTITIES: q("19,20,21,29"),
    RANGE_UNITS: q("KM"),
  });
  const c = body.trim().split("\n")[0].split(",").map((x) => x.trim());
  // 列：日時, (空), (空), r[km], rdot[km/s], delta[km], deldot[km/s], 1-way LT[分], 星座（RANGE_UNITS='KM' で r も km になる）
  const cells = c.slice(1).filter((x) => x !== "");
  const [sunKm, sunKmPerS, earthKm, earthKmPerS, lightMin] = cells.slice(0, 5).map(Number);
  return { earthKm, earthKmPerS, sunKm, sunKmPerS, lightSec: lightMin * 60, constellation: cells[5] ?? "" };
}

/** ユリウス日（TDB）→ UNIX 時間（ms）。TDB と UTC の差（約69秒）は、描画の目的では無視する */
export const jdToMs = (jd: number) => (jd - 2440587.5) * 86400_000;
