// 世界中の飛行機（地球儀用）。OpenSky の /states/all を範囲なしで聞く（1回4クレジット）
// 2分ごとに取り直す（1日ずっとでも 720回 × 4 = 2,880 クレジットで、上限 4,000 に収まる）
// OpenSky は AWS などのクラウドからの接続を止めるので、公開版（Vercel）からは聞かない：
//   手元の Mac の `pnpm collect`（scripts/collect.ts）が2分ごとに取って Upstash に置き、公開版はそれを読むだけ
//   手元の開発（vite）では、古くなっていればその場で取り直す
// - 経路：便名から、出発地と今の区間の行き先（VRS、手元の表なので OpenSky には聞かない）
// - 軌跡：取り直すたびに位置を保存しておき、16分前までの位置をつないで返す（OpenSky の /tracks は試験中で使えなかった）
import { getStore } from "@advent/store";
import { HttpError } from "./http.js";
import { statesWorld } from "./opensky.js";
import { routeOfSync } from "./route.js";
import { AIRPORTS } from "./tables.gen.js";

const KEY = "plane-overhead-guide:world:v3";
const TRAILS = "plane-overhead-guide:world:trails:v3";
const SNAP = "plane-overhead-guide:world:snap:v2:";
const INDEX = "plane-overhead-guide:world:snaps:v2";
/** これより古ければ取り直す（手元）・「古い」と画面に出す（公開版） */
export const FRESH_S = 150;
/** 収集が止まっても、最後の位置を1日は出す */
const KEEP_S = 24 * 3600;
/** 軌跡に使う位置の古さ */
const TRAIL_S = 16 * 60;
/** 経路の線から、これ以上離れている飛行機には経路を付けない（km） */
const MAX_OFF_KM = 300;

/** 1機ぶん：[icao24, 便名, 緯度, 経度, 高さ（m）, 向き（度）, 速さ（km/h）, 上昇（m/s）] */
export type WorldPlane = [string, string, number, number, number | null, number | null, number | null, number | null];

export interface World {
  time: number;
  planes: WorldPlane[];
  /** icao24 → [出発地, 行き先]（ICAO コード） */
  routes: Record<string, [string, string]>;
  /** 経路に出てくる空港：ICAO → [緯度, 経度, 日本語の名前, 英語の名前] */
  airports: Record<string, [number, number, string, string]>;
}

const r = (x: number | null, d: number) => (x == null ? null : Math.round(x * d) / d);

export type WorldWithTrails = World & { trails: Record<string, number[]> };

/** 保存してある世界の位置を読む。手元では、古ければ OpenSky から取り直す。公開版では読むだけ */
export async function world(): Promise<WorldWithTrails> {
  const store = getStore();
  const [cached, cachedTrails] = await Promise.all([store.get(KEY), store.get(TRAILS)]);
  const w = cached && cachedTrails ? ({ ...JSON.parse(cached), trails: JSON.parse(cachedTrails) } as WorldWithTrails) : null;
  if (w && Date.now() / 1000 - w.time < FRESH_S) return w;
  // 公開版（Vercel）は OpenSky に聞かない。古くても、あるものを返す
  if (process.env.VERCEL) {
    if (w) return w;
    throw new HttpError(503, "まだ飛行機の位置がありません（位置を集める手元の Mac が止まっています）。時間をおいて試してください");
  }
  return collectWorld();
}

/** OpenSky から世界の位置を取り、経路と軌跡を足して保存する（手元の Mac の `pnpm collect` と、手元の開発から） */
export async function collectWorld(): Promise<WorldWithTrails> {
  const store = getStore();
  const { time, states } = await statesWorld();
  const planes: WorldPlane[] = [];
  const routes: World["routes"] = {};
  const airports: World["airports"] = {};
  for (const s of states) {
    if (s.onGround) continue;
    planes.push([s.icao24, s.callsign, r(s.lat, 1000)!, r(s.lon, 1000)!, r(s.geoAlt ?? s.baroAlt, 0.1), r(s.track, 1), s.speed != null ? Math.round(s.speed * 3.6) : null, r(s.vrate, 10)]);
    const rt = s.callsign ? routeOfSync(s.callsign, s.lat, s.lon) : null;
    // 経路のデータが今の飛び方と合わない（出発地と行き先を結ぶ線から 300 km 以上離れている）ものは使わない。
    // 古い経路や、別の便に同じ便名が使われていることがある
    if (!rt || !AIRPORTS[rt.from] || !AIRPORTS[rt.to] || rt.offKm == null || rt.offKm > MAX_OFF_KM) continue;
    routes[s.icao24] = [rt.from, rt.to];
    for (const c of [rt.from, rt.to]) {
      const a = AIRPORTS[c];
      airports[c] ??= [r(a.lat, 1000)!, r(a.lon, 1000)!, a.ja ?? a.name, a.name];
    }
  }

  // 今回の位置を保存し、16分前までの位置から軌跡を作る（緯度・経度は 0.01° = 約1 km に丸める）
  // 同じ時刻（OpenSky の time）をもう保存していれば、軌跡はそのまま
  const snap: Record<string, [number, number]> = Object.fromEntries(planes.map((p) => [p[0], [r(p[2], 100)!, r(p[3], 100)!]]));
  await store.set(SNAP + time, JSON.stringify(snap), TRAIL_S + 300);
  const index = ((JSON.parse((await store.get(INDEX)) ?? "[]") as number[]).filter((t) => t > time - TRAIL_S && t !== time)).sort((a, b) => a - b);
  await store.set(INDEX, JSON.stringify([...index, time]), TRAIL_S + 300);
  const olds = await Promise.all(index.map(async (t) => JSON.parse((await store.get(SNAP + t)) ?? "{}") as Record<string, [number, number]>));
  const trails: Record<string, number[]> = {};
  for (const o of olds)
    for (const p of planes) {
      const q = o[p[0]];
      if (q) (trails[p[0]] ??= []).push(q[0], q[1]);
    }

  const out: World = { time, planes, routes, airports };
  // Upstash の1回の大きさの上限（1MB）より小さいときだけ保存する
  const a = JSON.stringify(out),
    b = JSON.stringify(trails);
  if (a.length < 950_000 && b.length < 950_000) await Promise.all([store.set(KEY, a, KEEP_S), store.set(TRAILS, b, KEEP_S)]);
  else console.warn(`大きすぎて保存しなかった：位置 ${Math.round(a.length / 1024)}KB、軌跡 ${Math.round(b.length / 1024)}KB`);
  return { ...out, trails };
}
