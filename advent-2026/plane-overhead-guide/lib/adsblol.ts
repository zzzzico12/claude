// adsb.lol の API（https://api.adsb.lol/docs）。データのライセンスは ODbL（出典：ADSB.lol contributors）
// - 1回で取れるのは、ある地点から半径 250 海里（約 460 km）の円の中だけ（世界中をまとめて取る方法はない）
// - 1日の回数：キーなしは接続元（IP）ごとに 500回、申し込みのキー（ADSBLOL_API_KEY）は 1,000回。超えると 429
// - 公開版で使う回数が上限を超えないように、こちらでも1日の回数を数えて止める（budget）
import { getStore } from "@advent/store";
import { gunzipSync } from "node:zlib";
import { HttpError } from "./http.js";
import { UA } from "./route.js";

const API = "https://api.adsb.lol";
/** 1回で聞ける円の半径（海里） */
export const MAX_NM = 250;

/** adsb.lol の1機（使うものだけ。名前は readsb の aircraft.json のまま） */
export interface Ac {
  hex: string;
  flight?: string;
  /** 登録記号・機種コード（adsb.lol の機体データベースから） */
  r?: string;
  t?: string;
  lat?: number;
  lon?: number;
  /** 気圧高度（フィート）。地上なら "ground" */
  alt_baro?: number | "ground";
  alt_geom?: number;
  /** 対地速度（ノット） */
  gs?: number;
  track?: number;
  /** 上昇・降下（フィート/分） */
  baro_rate?: number;
  geom_rate?: number;
  /** 位置を受けてからの秒 */
  seen_pos?: number;
}

/** 飛行機の形にそろえたもの（m・km/h・m/s） */
export interface AcPlane {
  icao24: string;
  callsign: string;
  lat: number;
  lon: number;
  altM: number | null;
  track: number | null;
  speedKmh: number | null;
  vrate: number | null;
  typecode: string | null;
  registration: string | null;
  /** 位置の時刻（UNIX 秒） */
  time: number;
}

/**
 * 1日に adsb.lol に聞く回数の上限（使う場所ごと）。キーの上限（1,000）・キーなしの上限（500）より少なめにして、
 * 手元の確かめや、ほかの使い方の分を残す
 */
export const BUDGET = { world: 470, live: 900 } as const;

async function count(kind: keyof typeof BUDGET): Promise<void> {
  const store = getStore();
  const key = `plane-overhead-guide:adsblol:${kind}:${new Date().toISOString().slice(0, 10)}`;
  const used = await store.incr(key, 26 * 3600);
  if (used > BUDGET[kind]) throw new HttpError(429, "今日の adsb.lol に聞ける回数を使い切りました。地球儀全体の位置（数時間前）だけを出します");
}

/**
 * adsb.lol に聞く。kind：数える場所（地球儀全体を集める・見ているところ）。失敗の理由は画面に出るようにする
 * 1日の上限とは別に、短い時間に続けて聞くと 429（retry-after は数秒〜1分）になる。2分以内なら待って、2回まで聞き直す
 */
async function call<T>(path: string, kind: keyof typeof BUDGET, wait = kind === "world"): Promise<T> {
  const key = process.env.ADSBLOL_API_KEY;
  for (let attempt = 0; ; attempt++) {
    await count(kind);
    let res: Response;
    try {
      res = await fetch(`${API}${path}`, { headers: { "User-Agent": UA, ...(key ? { "x-api-key": key } : {}) }, signal: AbortSignal.timeout(20_000) });
    } catch (err) {
      throw new HttpError(504, `adsb.lol に${(err as Error).name === "TimeoutError" ? "20秒待ってもつながりません" : "つながりません"}でした（${(err as Error).message}）`);
    }
    if (res.status === 429) {
      const after = Number(res.headers.get("retry-after") ?? 60);
      // 集める（手元の Mac）ときだけ待つ。画面からのとき（Vercel）は待たずに返す
      if (wait && attempt < 2 && after <= 120) {
        await new Promise((r) => setTimeout(r, (after + 1) * 1000));
        continue;
      }
      throw new HttpError(429, `adsb.lol が混んでいるか、1日の上限に達しました（${after < 120 ? `${after}秒後` : `${Math.ceil(after / 60)}分後`}から聞けます）`);
    }
    if (!res.ok) throw new HttpError(502, `adsb.lol が HTTP ${res.status} を返しました`);
    // 軌跡（trace）は gzip のまま返ってくることがある
    const buf = Buffer.from(await res.arrayBuffer());
    const text = buf[0] === 0x1f && buf[1] === 0x8b ? gunzipSync(buf).toString("utf8") : buf.toString("utf8");
    return JSON.parse(text) as T;
  }
}

const FT = 0.3048;
const r = (x: number, d: number) => Math.round(x * d) / d;

/** adsb.lol の1機 → 飛行機の形。地上にいるもの・位置がないもの・番号が ICAO でないもの（~ で始まる）は null */
export function toPlane(a: Ac, now: number): AcPlane | null {
  if (a.lat == null || a.lon == null || a.alt_baro === "ground" || a.hex.startsWith("~")) return null;
  const alt = a.alt_geom ?? (typeof a.alt_baro === "number" ? a.alt_baro : null);
  const rate = a.geom_rate ?? a.baro_rate;
  return {
    icao24: a.hex.toLowerCase(),
    callsign: (a.flight ?? "").trim(),
    lat: r(a.lat, 1000),
    lon: r(a.lon, 1000),
    altM: alt != null ? Math.round(alt * FT) : null,
    track: a.track != null ? Math.round(a.track) : null,
    speedKmh: a.gs != null ? Math.round(a.gs * 1.852) : null,
    vrate: rate != null ? r((rate * FT) / 60, 10) : null,
    typecode: a.t || null,
    registration: a.r || null,
    time: Math.round(now / 1000 - (a.seen_pos ?? 0)),
  };
}

/** 地点のまわり（半径 nm 海里、250 まで）の飛行機 */
export async function near(lat: number, lon: number, nm: number, kind: keyof typeof BUDGET): Promise<{ time: number; planes: AcPlane[] }> {
  const j = await call<{ ac: Ac[]; now: number }>(`/v2/point/${lat.toFixed(3)}/${lon.toFixed(3)}/${Math.min(MAX_NM, Math.round(nm))}`, kind);
  const now = j.now ?? Date.now();
  return { time: Math.round(now / 1000), planes: (j.ac ?? []).map((a) => toPlane(a, now)).filter((p): p is AcPlane => !!p) };
}

/** 1機（機体の番号で） */
export async function byHex(icao24: string): Promise<AcPlane | null> {
  const j = await call<{ ac: Ac[]; now: number }>(`/v2/hex/${icao24}`, "live");
  const a = j.ac?.[0];
  return a ? toPlane(a, j.now ?? Date.now()) : null;
}

export interface Trace {
  /** 機種の名前（"BOEING 737-800" など） */
  desc: string | null;
  typecode: string | null;
  registration: string | null;
  /** 最近の位置 [緯度, 経度, 緯度, 経度, …]（古い順） */
  points: number[];
}

/** 1機の最近の軌跡（今の飛行の、終わりのほう。readsb の trace の形：[基準からの秒, 緯度, 経度, 高さ, …]） */
export async function recentTrace(icao24: string): Promise<Trace> {
  const j = await call<{ desc?: string; t?: string; r?: string; trace?: [number, number, number, ...unknown[]][] }>(`/1/trace/recent/${icao24}`, "live");
  const points: number[] = [];
  for (const p of j.trace ?? []) if (typeof p[1] === "number" && typeof p[2] === "number") points.push(r(p[1], 100), r(p[2], 100));
  return { desc: j.desc ?? null, typecode: j.t ?? null, registration: j.r ?? null, points };
}
