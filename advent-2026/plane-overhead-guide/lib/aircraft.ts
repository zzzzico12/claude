// 機体の番号（icao24）→ 機種・登録記号。pnpm data で作った lib/aircraft.tsv.gz（OpenSky の機体データベースから）を読む
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { TYPES } from "./tables.gen.js";

let table: Map<string, [string, string]> | null = null;
function load() {
  if (table) return table;
  table = new Map();
  const text = gunzipSync(readFileSync(new URL("./aircraft.tsv.gz", import.meta.url))).toString("utf8");
  for (const line of text.split("\n")) {
    const [hex, tc, reg] = line.split("\t");
    table.set(hex, [tc, reg]);
  }
  return table;
}

export interface AircraftInfo {
  /** ICAO の機種コード（B789 など） */
  typecode: string;
  manufacturer?: string;
  model?: string;
  /** 登録記号（JA892A など） */
  registration?: string;
  /** 種類：L2J（陸上機・エンジン2つ・ジェット）など */
  kind?: string;
}

export function aircraftOf(icao24: string): AircraftInfo | null {
  const a = load().get(icao24.toLowerCase());
  if (!a) return null;
  const t = TYPES[a[0]];
  return { typecode: a[0], registration: a[1] || undefined, ...(t ? { manufacturer: t[0], model: t[1], kind: t[2] } : {}) };
}
