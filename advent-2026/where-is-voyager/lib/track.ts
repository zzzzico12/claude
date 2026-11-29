// 位置のデータ（public/data/trajectories.json）を読み、好きな時刻の位置を出す（画面と API の両方で使う）
export interface Track {
  count: number;
  /** uint32 の時刻（1970年からの分）を base64 で。最接近の前後は1時間おき、ほかは数日おき */
  t: string;
  /** float32 の x,y,z（au）を base64 で */
  xyz: string;
}

export interface Milestone {
  craft: string;
  body: number;
  time: string;
  km: number;
}

export interface Event {
  craft: string;
  kind: "lightday" | "au";
  value: number;
  time: string;
}

export interface Trajectories {
  fetchedAt: string;
  /** データの終わり（取った日） */
  until: string;
  events: Event[];
  craft: Record<string, Track>;
  bodies: Record<string, Track>;
  milestones: Milestone[];
}

export type Vec = [number, number, number];

function bytes(b64: string): ArrayBuffer {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out.buffer;
}

export class Path {
  readonly time: Float64Array;
  readonly xyz: Float32Array;
  readonly start: number;
  readonly end: number;
  constructor(t: Track) {
    // ブラウザでも Node でも動くように atob を使う
    this.time = Float64Array.from(new Uint32Array(bytes(t.t)), (m) => m * 60_000);
    this.xyz = new Float32Array(bytes(t.xyz));
    this.start = this.time[0];
    this.end = this.time[this.time.length - 1];
  }
  /** 時刻 ms より前で、いちばん近い点の番号 */
  index(ms: number): number {
    let lo = 0,
      hi = this.time.length - 1;
    if (ms >= this.end) return hi;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (this.time[mid] <= ms) lo = mid;
      else hi = mid;
    }
    return lo;
  }
  /** 時刻 ms の位置（au）。範囲の外は null。点のあいだは直線で補う */
  at(ms: number): Vec | null {
    if (ms < this.start || ms > this.end) return null;
    const i = Math.min(this.index(ms), this.time.length - 2);
    const u = (ms - this.time[i]) / (this.time[i + 1] - this.time[i]);
    const a = i * 3,
      b = a + 3;
    return [this.xyz[a] + (this.xyz[b] - this.xyz[a]) * u, this.xyz[a + 1] + (this.xyz[b + 1] - this.xyz[a + 1]) * u, this.xyz[a + 2] + (this.xyz[b + 2] - this.xyz[a + 2]) * u];
  }
}

export const dist = (a: Vec, b: Vec) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
