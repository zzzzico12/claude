// 位置のデータ（public/data/trajectories.json）を読み、好きな時刻の位置を出す（画面と API の両方で使う）
export interface Track {
  start: number;
  stepDays: number;
  count: number;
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
  /** データを取った日（これより先は予報） */
  now: string;
  /** 年表の終わり */
  until: string;
  events: Event[];
  craft: Record<string, Track>;
  bodies: Record<string, Track>;
  milestones: Milestone[];
}

export type Vec = [number, number, number];

/** base64 の float32 を読む（ブラウザでも Node でも動くように atob を使う） */
export function decode(t: Track): Float32Array {
  const bin = atob(t.xyz);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Float32Array(bytes.buffer);
}

export class Path {
  readonly xyz: Float32Array;
  readonly end: number;
  constructor(readonly t: Track) {
    this.xyz = decode(t);
    this.end = t.start + (t.count - 1) * t.stepDays * 86400_000;
  }
  /** 時刻 ms の位置（au）。範囲の外は null。点のあいだは直線で補う */
  at(ms: number): Vec | null {
    if (ms < this.t.start || ms > this.end) return null;
    const f = (ms - this.t.start) / (this.t.stepDays * 86400_000);
    const i = Math.min(Math.floor(f), this.t.count - 2);
    const u = f - i;
    const a = i * 3,
      b = a + 3;
    return [this.xyz[a] + (this.xyz[b] - this.xyz[a]) * u, this.xyz[a + 1] + (this.xyz[b + 1] - this.xyz[a + 1]) * u, this.xyz[a + 2] + (this.xyz[b + 2] - this.xyz[a + 2]) * u];
  }
}

export const dist = (a: Vec, b: Vec) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
