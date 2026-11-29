// 世界中の飛行機（地球儀用）。OpenSky の /states/all を範囲なしで聞く（1回4クレジット）
// 全員で使い回して2分ごとに取り直す（1日ずっと見られても 720回 × 4 = 2,880 クレジットで、上限 4,000 に収まる）
import { getStore } from "@advent/store";
import { statesWorld } from "./opensky.js";

const KEY = "plane-overhead-guide:world:v1";
const TTL = 120;

/** 1機ぶん：[icao24, 便名, 緯度, 経度, 高さ（m）, 向き（度）, 速さ（km/h）, 上昇（m/s）] */
export type WorldPlane = [string, string, number, number, number | null, number | null, number | null, number | null];

export async function world(): Promise<{ time: number; planes: WorldPlane[] }> {
  const store = getStore();
  const cached = await store.get(KEY);
  if (cached) return JSON.parse(cached);
  const { time, states } = await statesWorld();
  const r = (x: number | null, d: number) => (x == null ? null : Math.round(x * d) / d);
  const planes: WorldPlane[] = states
    .filter((s) => !s.onGround)
    .map((s) => [s.icao24, s.callsign, r(s.lat, 1000)!, r(s.lon, 1000)!, r(s.geoAlt ?? s.baroAlt, 0.1), r(s.track, 1), s.speed != null ? Math.round(s.speed * 3.6) : null, r(s.vrate, 10)]);
  const out = { time, planes };
  // Upstash の1回の大きさの上限（1MB）より小さいことを確かめてから保存する
  const text = JSON.stringify(out);
  if (text.length < 900_000) await store.set(KEY, text, TTL);
  return out;
}
