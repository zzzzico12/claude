// 地図を拡大したところだけ、今の位置（adsb.lol、ODbL）。地球儀全体は3時間ごとなので、人が見ているところだけを新しくする
// - 見ている中心を格子（緯度 2°・経度はそれに合わせた幅）に丸め、その格子の中心から半径 250 海里（約 460 km）を聞く
// - 同じ格子は全員で使い回して2分ごと。1日の回数は adsblol.ts の BUDGET.live まで
// - 軌跡：取り直すたびに位置を保存しておき、16分前までの位置をつないで返す
import { getStore } from "@advent/store";
import { MAX_NM, near } from "./adsblol.js";
import { toWorldPlane, withRoutes, type World } from "./world.js";

/** 同じ格子の位置を使い回す秒 */
const FRESH_S = 120;
/** 軌跡に使う位置の古さ（秒） */
const TRAIL_S = 16 * 60;
const CELL_DEG = 2;
export const LIVE_KM = MAX_NM * 1.852;

export type Live = World & { center: [number, number]; radiusKm: number; trails: Record<string, number[]> };

/** 見ている中心 → 格子の中心（近くを見ている人どうしで使い回すため） */
export function cellOf(lat: number, lon: number): [number, number] {
  const la = Math.max(-80, Math.min(80, Math.round(lat / CELL_DEG) * CELL_DEG));
  const step = CELL_DEG / Math.max(0.25, Math.cos((la * Math.PI) / 180));
  let lo = Math.round(lon / step) * step;
  lo = ((((lo + 180) % 360) + 360) % 360) - 180;
  return [la, Math.round(lo * 100) / 100];
}

export async function live(lat: number, lon: number): Promise<Live> {
  const [cla, clo] = cellOf(lat, lon);
  const id = `${cla}:${clo}`;
  const store = getStore();
  const KEY = `plane-overhead-guide:live:v1:${id}`;
  const cached = await store.get(KEY);
  if (cached) return JSON.parse(cached) as Live;

  const { time, planes: ps } = await near(cla, clo, MAX_NM, "live");
  const planes = ps.map(toWorldPlane);

  // 今回の位置を保存し、16分前までの位置から軌跡を作る（緯度・経度は 0.01° = 約1 km に丸める）
  const SNAP = `plane-overhead-guide:live:snap:v1:${id}:`;
  const INDEX = `plane-overhead-guide:live:snaps:v1:${id}`;
  const snap: Record<string, [number, number]> = Object.fromEntries(planes.map((p) => [p[0], [Math.round(p[2] * 100) / 100, Math.round(p[3] * 100) / 100]]));
  await store.set(SNAP + time, JSON.stringify(snap), TRAIL_S + 300);
  const index = (JSON.parse((await store.get(INDEX)) ?? "[]") as number[]).filter((t) => t > time - TRAIL_S && t !== time).sort((a, b) => a - b);
  await store.set(INDEX, JSON.stringify([...index, time]), TRAIL_S + 300);
  const olds = await Promise.all(index.map(async (t) => JSON.parse((await store.get(SNAP + t)) ?? "{}") as Record<string, [number, number]>));
  const trails: Record<string, number[]> = {};
  for (const o of olds)
    for (const p of planes) {
      const q = o[p[0]];
      if (q) (trails[p[0]] ??= []).push(q[0], q[1]);
    }

  const out: Live = { time, planes, ...withRoutes(planes), center: [cla, clo], radiusKm: Math.round(LIVE_KM), trails };
  await store.set(KEY, JSON.stringify(out), FRESH_S);
  return out;
}
