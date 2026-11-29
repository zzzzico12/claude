// OpenSky Network の REST API（https://openskynetwork.github.io/opensky-api/rest.html）
// 2026年3月から OAuth2（client credentials）が必要。トークンは30分使えるので、切れる少し前まで使い回す
// 半径10km の四角は1回1クレジット（1日4,000クレジット）。同じ場所は10秒保存して、聞きすぎないようにする
import { getStore } from "@advent/store";
import { HttpError } from "./http.js";
import { bbox } from "./geo.js";
import { UA } from "./route.js";

const TOKEN_URL = "https://auth.opensky-network.org/auth/realms/opensky-network/protocol/openid-connect/token";
const API = "https://opensky-network.org/api";

let token: { value: string; until: number } | null = null;

/**
 * OpenSky に聞く。失敗したときは、理由（HTTP の番号・時間切れ）が画面に出るようにする
 * OpenSky のドキュメント：「AWS などのクラウドからの接続は、乱用が多いため止めることがある」
 */
async function call(url: string, init: RequestInit = {}): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(url, { ...init, headers: { "User-Agent": UA, ...(init.headers ?? {}) }, signal: AbortSignal.timeout(20_000) });
  } catch (err) {
    const timeout = (err as Error).name === "TimeoutError";
    throw new HttpError(504, `OpenSky に${timeout ? "20秒待ってもつながりません" : "つながりません"}でした（${(err as Error).message}）。OpenSky はクラウド（AWS など）からの接続を止めることがあります`);
  }
  if (res.status === 429) throw new HttpError(429, "OpenSky の1日の上限に達しました。時間をおいて試してください");
  if (!res.ok) throw new HttpError(502, `OpenSky が HTTP ${res.status} を返しました${res.status === 403 ? "（クラウドからの接続が止められている可能性があります）" : ""}`);
  return res;
}

async function getToken(): Promise<string> {
  if (token && Date.now() < token.until) return token.value;
  const id = process.env.OPENSKY_CLIENT_ID,
    secret = process.env.OPENSKY_CLIENT_SECRET;
  if (!id || !secret) throw new HttpError(500, "OPENSKY_CLIENT_ID と OPENSKY_CLIENT_SECRET を設定してください");
  const res = await call(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "client_credentials", client_id: id, client_secret: secret }),
  });
  const j = (await res.json()) as { access_token: string; expires_in?: number };
  // 切れる1分前まで使う
  token = { value: j.access_token, until: Date.now() + ((j.expires_in ?? 1800) - 60) * 1000 };
  return token.value;
}

/** OpenSky の状態ベクトル（配列の順番は API の決まりどおり） */
export interface State {
  icao24: string;
  callsign: string;
  country: string;
  /** 位置の時刻（UNIX 秒） */
  timePosition: number | null;
  lon: number;
  lat: number;
  /** 気圧高度（m） */
  baroAlt: number | null;
  onGround: boolean;
  /** 対地速度（m/s） */
  speed: number | null;
  /** 進む向き（度。北が0、時計回り） */
  track: number | null;
  /** 上昇（+）・降下（-）の速さ（m/s） */
  vrate: number | null;
  /** GPS の高度（m） */
  geoAlt: number | null;
  /** 0：情報なし、2：小型、3：小さめ、4：大型、5：757 くらい、6：大型（ヘビー）、8：ヘリ など */
  category: number;
}

/** 状態ベクトル（配列）を読む */
function toState(s: unknown[]): State {
  return {
    icao24: String(s[0]),
    callsign: String(s[1] ?? "").trim(),
    country: String(s[2] ?? ""),
    timePosition: (s[3] as number) ?? null,
    lon: s[5] as number,
    lat: s[6] as number,
    baroAlt: (s[7] as number) ?? null,
    onGround: !!s[8],
    speed: (s[9] as number) ?? null,
    track: (s[10] as number) ?? null,
    vrate: (s[11] as number) ?? null,
    geoAlt: (s[13] as number) ?? null,
    category: (s[17] as number) ?? 0,
  };
}

/**
 * 半径 radiusKm の四角の中の飛行機。at（UNIX 秒）を渡すと、その時刻の位置（キーがあれば1時間前まで。5秒きざみ）
 * 今の位置は10秒、過去の位置は変わらないので1時間保存する
 */
export async function statesNear(lat: number, lon: number, radiusKm: number, at?: number): Promise<{ time: number; states: State[] }> {
  // 約100m 単位で丸めて保存の鍵にする（近くの人どうしで使い回す）
  const key = `plane-overhead-guide:states:v1:${lat.toFixed(3)}:${lon.toFixed(3)}:${radiusKm}${at ? `:${at}` : ""}`;
  const store = getStore();
  const cached = await store.get(key);
  if (cached) return JSON.parse(cached);
  const b = bbox(lat, lon, radiusKm);
  const q = new URLSearchParams({ lamin: b.lamin.toFixed(4), lomin: b.lomin.toFixed(4), lamax: b.lamax.toFixed(4), lomax: b.lomax.toFixed(4), extended: "1", ...(at ? { time: String(at) } : {}) });
  const res = await call(`${API}/states/all?${q}`, { headers: { Authorization: `Bearer ${await getToken()}` } });
  const j = (await res.json()) as { time: number; states: unknown[][] | null };
  const states: State[] = (j.states ?? []).filter((s) => typeof s[5] === "number" && typeof s[6] === "number").map(toState);
  const out = { time: j.time, states };
  await store.set(key, JSON.stringify(out), at ? 3600 : 10);
  return out;
}

/** 世界中（範囲なし。1回4クレジット） */
export async function statesWorld(): Promise<{ time: number; states: State[] }> {
  const res = await call(`${API}/states/all`, { headers: { Authorization: `Bearer ${await getToken()}` } });
  const j = (await res.json()) as { time: number; states: unknown[][] | null };
  return { time: j.time, states: (j.states ?? []).filter((s) => typeof s[5] === "number" && typeof s[6] === "number").map(toState) };
}
