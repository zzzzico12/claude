// 世界中の飛行機（地球儀全体）。adsb.lol（ODbL）から、飛行機の多いところに並べた円（lib/circles.gen.ts、56個）を順に聞いて集める
// adsb.lol は1回で半径 250 海里の円しか取れず（3秒おきに聞くので、1回集めるのに3〜4分）、1日の回数にも上限がある（キーなし 500回）ので、3時間ごとに1回（56回 × 8 = 448回/日）
// 集めるのは手元の Mac の `pnpm collect`（scripts/collect.ts）。公開版（Vercel）は Upstash に置いたものを読むだけ
//   手元の開発（vite）でも、自動では集めない（回数を使うので。`pnpm collect --once` で集める）
// 地図を拡大したところだけは、今の位置を取り直す（lib/live.ts）
// - 経路：便名から、出発地と今の区間の行き先（VRS、手元の表）
import { getStore } from "@advent/store";
import { MAX_NM, near, type AcPlane } from "./adsblol.js";
import { CIRCLES } from "./circles.gen.js";
import { HttpError } from "./http.js";
import { routeOfSync } from "./route.js";
import { AIRPORTS } from "./tables.gen.js";

const KEY = "plane-overhead-guide:world:v4";
/** 集める間隔（秒） */
export const EVERY_S = 3 * 3600;
/** 収集が止まっても、最後の位置を1日は出す */
const KEEP_S = 24 * 3600;
/** 経路の線から、これ以上離れている飛行機には経路を付けない（km） */
const MAX_OFF_KM = 300;

/** 1機ぶん：[icao24, 便名, 緯度, 経度, 高さ（m）, 向き（度）, 速さ（km/h）, 上昇（m/s）, 機種コード, 登録記号] */
export type WorldPlane = [string, string, number, number, number | null, number | null, number | null, number | null, string | null, string | null];

export interface World {
  /** 位置の時刻（UNIX 秒）：集め終わったとき */
  time: number;
  planes: WorldPlane[];
  /** icao24 → [出発地, 行き先]（ICAO コード） */
  routes: Record<string, [string, string]>;
  /** 経路に出てくる空港：ICAO → [緯度, 経度, 日本語の名前, 英語の名前] */
  airports: Record<string, [number, number, string, string]>;
}

const r = (x: number, d: number) => Math.round(x * d) / d;

export const toWorldPlane = (p: AcPlane): WorldPlane => [p.icao24, p.callsign, p.lat, p.lon, p.altM, p.track, p.speedKmh, p.vrate, p.typecode, p.registration];

/** 飛行機の並びに、経路（出発地・行き先）と空港を足す */
export function withRoutes(planes: WorldPlane[]): Pick<World, "routes" | "airports"> {
  const routes: World["routes"] = {};
  const airports: World["airports"] = {};
  for (const p of planes) {
    const rt = p[1] ? routeOfSync(p[1], p[2], p[3]) : null;
    // 経路のデータが今の飛び方と合わない（出発地と行き先を結ぶ線から 300 km 以上離れている）ものは使わない。
    // 古い経路や、別の便に同じ便名が使われていることがある
    if (!rt || !AIRPORTS[rt.from] || !AIRPORTS[rt.to] || rt.offKm == null || rt.offKm > MAX_OFF_KM) continue;
    routes[p[0]] = [rt.from, rt.to];
    for (const c of [rt.from, rt.to]) {
      const a = AIRPORTS[c];
      airports[c] ??= [r(a.lat, 1000), r(a.lon, 1000), a.ja ?? a.name, a.name];
    }
  }
  return { routes, airports };
}

/** 保存してある世界の位置を読む（公開版・手元とも、読むだけ） */
export async function world(): Promise<World> {
  const cached = await getStore().get(KEY);
  if (cached) return JSON.parse(cached) as World;
  throw new HttpError(503, "まだ飛行機の位置がありません（位置を集める手元の Mac が止まっています）。時間をおいて試してください");
}

/** adsb.lol から、円を順に聞いて世界の位置を集め、経路を足して保存する（手元の Mac の `pnpm collect` から） */
export async function collectWorld(log: (s: string) => void = () => {}): Promise<World> {
  const byHex = new Map<string, AcPlane>();
  let failed = 0;
  for (const [i, c] of CIRCLES.entries()) {
    try {
      const { planes } = await near(c.lat, c.lon, MAX_NM, "world");
      // 円が重なるところは、新しい位置を残す
      for (const p of planes) if (!byHex.has(p.icao24) || byHex.get(p.icao24)!.time < p.time) byHex.set(p.icao24, p);
    } catch (err) {
      failed++;
      log(`円 ${i + 1}（${c.lat}, ${c.lon}）：${(err as Error).message}`);
      // 待っても聞けない（1日の上限）なら、そこでやめる（あるもので保存する）
      if ((err as { status?: number }).status === 429) break;
    }
    // adsb.lol に負担をかけないよう、3秒あける（続けて聞くと 429 になる）
    await new Promise((res) => setTimeout(res, 3000));
  }
  if (!byHex.size) throw new HttpError(502, `adsb.lol から1機も取れませんでした（失敗 ${failed} 回）`);
  const planes = [...byHex.values()].map(toWorldPlane);
  const out: World = { time: Math.round(Date.now() / 1000), planes, ...withRoutes(planes) };
  const s = JSON.stringify(out);
  // Upstash の1回の大きさの上限（1MB）より小さいときだけ保存する
  if (s.length < 950_000) await getStore().set(KEY, s, KEEP_S);
  else log(`大きすぎて保存しなかった：${Math.round(s.length / 1024)}KB`);
  return out;
}
