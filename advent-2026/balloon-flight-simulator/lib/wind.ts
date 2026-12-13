// 高さごとの風（Open-Meteo の GFS）を、軌跡が近づいたところだけ取りにいき、場所・高さ・時刻で補間する（画面・API・評価で同じものを使う）
//
// - 0.5° ごとの格子の点。軌跡が近づいたら、そのまわり 4×4 点のうち、まだ持っていない点を1回でまとめて取る
// - 1つの点には、1時間ごとに、地上 10 m の風と、気圧面 20 段（1000〜10 hPa）の風・ジオポテンシャル高度（≒ 海からの高さ）
// - 高さ：その点・その時刻の各気圧面の高さで線形に補間する（いちばん下より下は地上の風、いちばん上より上はいちばん上の風）
// - 場所：まわり4点で双一次。時刻：前後の1時間で線形

export const LEVELS = [1000, 950, 900, 850, 800, 700, 600, 500, 400, 300, 250, 200, 150, 100, 70, 50, 30, 20, 15, 10] as const;
export const STEP = 0.5;

const VARS = ["wind_speed_10m", "wind_direction_10m", ...LEVELS.flatMap((l) => [`wind_speed_${l}hPa`, `wind_direction_${l}hPa`, `geopotential_height_${l}hPa`])].join(",");

/** 取りかた：今の予報（GFS）か、過去の予報（評価用：Historical Forecast API） */
export type WindSource = { kind: "forecast" } | { kind: "historical"; start: string; end: string };

export function windUrl(src: WindSource, lats: number[], lons: number[]): string {
  const q = `latitude=${lats.join(",")}&longitude=${lons.join(",")}&hourly=${VARS}&wind_speed_unit=ms&timeformat=unixtime&cell_selection=nearest`;
  if (src.kind === "forecast") return `https://api.open-meteo.com/v1/gfs?${q}&past_hours=2&forecast_hours=7`;
  return `https://historical-forecast-api.open-meteo.com/v1/forecast?${q}&models=gfs_seamless&start_date=${src.start}&end_date=${src.end}`;
}

interface PointData {
  elevation: number;
  /** 時刻（ミリ秒） */
  times: number[];
  /** 時刻ごとの、下から上への [高さ m, u, v]（u：東向き、v：北向き、m/s） */
  prof: { z: Float32Array; u: Float32Array; v: Float32Array }[];
}

interface OmResponse {
  latitude: number;
  longitude: number;
  elevation: number;
  hourly: Record<string, (number | null)[]>;
  error?: boolean;
  reason?: string;
}

/** 風速・風向（吹いてくる向き）→ 東向き・北向き */
const uv = (s: number, dir: number): [number, number] => [-s * Math.sin((dir * Math.PI) / 180), -s * Math.cos((dir * Math.PI) / 180)];

function toPoint(r: OmResponse): PointData {
  const h = r.hourly;
  const times = (h.time as number[]).map((t) => t * 1000);
  const prof = times.map((_, k) => {
    const rows: [number, number, number][] = [];
    const s10 = h.wind_speed_10m[k],
      d10 = h.wind_direction_10m[k];
    const zg = r.elevation + 10;
    if (s10 != null && d10 != null) rows.push([zg, ...uv(s10, d10)]);
    for (const l of LEVELS) {
      const z = h[`geopotential_height_${l}hPa`]?.[k],
        s = h[`wind_speed_${l}hPa`]?.[k],
        d = h[`wind_direction_${l}hPa`]?.[k];
      // 地面より下にある気圧面（山の上の 1000 hPa など）は使わない
      if (z == null || s == null || d == null || z <= zg) continue;
      rows.push([z, ...uv(s, d)]);
    }
    rows.sort((a, b) => a[0] - b[0]);
    return { z: Float32Array.from(rows, (r) => r[0]), u: Float32Array.from(rows, (r) => r[1]), v: Float32Array.from(rows, (r) => r[2]) };
  });
  return { elevation: r.elevation, times, prof };
}

function vertical(p: { z: Float32Array; u: Float32Array; v: Float32Array }, alt: number): [number, number] {
  const n = p.z.length;
  if (n === 0) return [0, 0];
  if (alt <= p.z[0]) return [p.u[0], p.v[0]];
  if (alt >= p.z[n - 1]) return [p.u[n - 1], p.v[n - 1]];
  let i = 1;
  while (p.z[i] < alt) i++;
  const f = (alt - p.z[i - 1]) / (p.z[i] - p.z[i - 1]);
  return [p.u[i - 1] + (p.u[i] - p.u[i - 1]) * f, p.v[i - 1] + (p.v[i] - p.v[i - 1]) * f];
}

function atPoint(pd: PointData, alt: number, t: number): [number, number] {
  const ts = pd.times;
  if (t <= ts[0]) return vertical(pd.prof[0], alt);
  if (t >= ts[ts.length - 1]) return vertical(pd.prof[ts.length - 1], alt);
  let k = 1;
  while (ts[k] < t) k++;
  const f = (t - ts[k - 1]) / (ts[k] - ts[k - 1]);
  const a = vertical(pd.prof[k - 1], alt),
    b = vertical(pd.prof[k], alt);
  return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
}

export class WindField {
  private pts = new Map<string, PointData>();
  /** 取った回数（評価・画面の表示用） */
  requests = 0;
  constructor(
    private src: WindSource,
    private fetcher: (url: string) => Promise<OmResponse[]> = defaultFetch,
  ) {}

  private key = (i: number, j: number) => `${i},${j}`;

  /** その場所のまわり4点を持っているか */
  has(lat: number, lon: number): boolean {
    const i = Math.floor(lat / STEP),
      j = Math.floor(lon / STEP);
    return this.pts.has(this.key(i, j)) && this.pts.has(this.key(i + 1, j)) && this.pts.has(this.key(i, j + 1)) && this.pts.has(this.key(i + 1, j + 1));
  }

  /** その場所のまわり 4×4 点のうち、持っていない点をまとめて取る */
  async ensure(lat: number, lon: number): Promise<void> {
    const i0 = Math.floor(lat / STEP) - 1,
      j0 = Math.floor(lon / STEP) - 1;
    const need: [number, number][] = [];
    for (let i = i0; i < i0 + 4; i++) for (let j = j0; j < j0 + 4; j++) if (!this.pts.has(this.key(i, j))) need.push([i, j]);
    if (!need.length) return;
    const rs = await this.fetcher(
      windUrl(
        this.src,
        need.map(([i]) => +(i * STEP).toFixed(2)),
        need.map(([, j]) => +(j * STEP).toFixed(2)),
      ),
    );
    this.requests++;
    need.forEach(([i, j], k) => this.pts.set(this.key(i, j), toPoint(rs[k])));
  }

  /** 東向き・北向きの風（m/s）。まわりの点を持っていなければ null */
  sample(lat: number, lon: number, alt: number, t: number): [number, number] | null {
    const y = lat / STEP,
      x = lon / STEP;
    const i = Math.floor(y),
      j = Math.floor(x);
    const a = this.pts.get(this.key(i, j)),
      b = this.pts.get(this.key(i, j + 1)),
      c = this.pts.get(this.key(i + 1, j)),
      d = this.pts.get(this.key(i + 1, j + 1));
    if (!a || !b || !c || !d) return null;
    const fy = y - i,
      fx = x - j;
    const wa = atPoint(a, alt, t),
      wb = atPoint(b, alt, t),
      wc = atPoint(c, alt, t),
      wd = atPoint(d, alt, t);
    const mix = (k: 0 | 1) => (wa[k] * (1 - fx) + wb[k] * fx) * (1 - fy) + (wc[k] * (1 - fx) + wd[k] * fx) * fy;
    return [mix(0), mix(1)];
  }
}

async function defaultFetch(url: string): Promise<OmResponse[]> {
  for (let attempt = 0; ; attempt++) {
    // 応答が来ないまま待ち続けないよう、1 回 20 秒まで（サーバーの解説は全体で 50 秒まで）
    let res: Response;
    try {
      res = await fetch(url, { signal: AbortSignal.timeout(20_000) });
    } catch {
      if (attempt < 1) continue;
      throw new Error("風の予報の読み込みが時間切れになりました（Open-Meteo が混んでいます）。しばらくしてから試してください");
    }
    if (res.ok) {
      const j = await res.json();
      return Array.isArray(j) ? j : [j];
    }
    // 混んでいるとき（429）は少し待ってやり直す
    if ((res.status === 429 || res.status >= 500) && attempt < 3) {
      await new Promise((r) => setTimeout(r, 2000 * (attempt + 1)));
      continue;
    }
    let reason = "";
    try {
      reason = (await res.json()).reason ?? "";
    } catch {
      /* 本文なし */
    }
    if (res.status === 429)
      throw new Error(`風の予報を読み込める回数の上限に達しました（Open-Meteo の無料版は、つないでいる場所ごとに1分・1時間・1日の上限があります）。しばらくしてから試してください（${reason}）`);
    throw new Error(`風のデータを取れませんでした（Open-Meteo ${res.status}${reason ? `：${reason}` : ""}）`);
  }
}

/** 地面の高さ（m、Open-Meteo の標高 API。海は 0）。一度に 100 点まで */
export async function elevations(lats: number[], lons: number[]): Promise<number[]> {
  const out: number[] = [];
  for (let k = 0; k < lats.length; k += 100) {
    const la = lats.slice(k, k + 100).map((v) => v.toFixed(4)),
      lo = lons.slice(k, k + 100).map((v) => v.toFixed(4));
    const res = await fetch(`https://api.open-meteo.com/v1/elevation?latitude=${la.join(",")}&longitude=${lo.join(",")}`, { signal: AbortSignal.timeout(15_000) }).catch(() => {
      throw new Error("地面の高さの読み込みが時間切れになりました（Open-Meteo が混んでいます）。しばらくしてから試してください");
    });
    if (!res.ok) throw new Error(`地面の高さを取れませんでした（Open-Meteo ${res.status}）`);
    out.push(...((await res.json()).elevation as number[]).map((e) => Math.max(0, e)));
  }
  return out;
}
