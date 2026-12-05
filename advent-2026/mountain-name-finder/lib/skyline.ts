// 写真から、空と山の境目（稜線）を取り出す（画面と評価で同じものを使う）
//
// 空は模様（明るさの急な変化）が少ない。列ごとに上からたどって、変化の強さが「しきい値」を超えた最初の行を境目にする。
// しきい値はいくつか試し、空の部分と地面の部分が、それぞれいちばん色がまとまる（色のばらつきが小さい）ものを選ぶ
// （Shen & Wang, "Sky Region Detection in a Single Image for Autonomous Ground Robot Navigation", 2013 と同じ考え方）。
// そのあと、隣の列とあまり離れないように、まとめてなめらかにする（中央値）。
//
// はじめは「境目より上の空らしさ − 下の空らしさ」で選んでいたが、手前の橋・家並み・河原の模様に引っぱられた。
// 次に「上の帯の色」を空の色として使ったが、空の色が地平線に向かって変わるので、境目が上に張りついた（2026-12-05、評価で分かった）
// 上の端から模様がある列（木の枝が上まで来ている など）や、境目が下の端まで行った列は「自信なし」にして、照らし合わせで使わない

export interface Skyline {
  width: number;
  height: number;
  /** 列ごとの境目の行（0 が上） */
  y: Float32Array;
  /** 列ごとの自信（0〜1） */
  conf: Float32Array;
}

/** 3×3 の共分散行列の行列式と、いちばん大きい固有値 */
function covStats(sum: number[], sq: number[][], n: number): { det: number; eig: number } {
  if (n < 2) return { det: 0, eig: 0 };
  const m = sum.map((v) => v / n);
  const c = [0, 1, 2].map((i) => [0, 1, 2].map((j) => sq[i][j] / n - m[i] * m[j]));
  const det = c[0][0] * (c[1][1] * c[2][2] - c[1][2] * c[2][1]) - c[0][1] * (c[1][0] * c[2][2] - c[1][2] * c[2][0]) + c[0][2] * (c[1][0] * c[2][1] - c[1][1] * c[2][0]);
  // いちばん大きい固有値：べき乗法
  let v = [1, 1, 1];
  let eig = 0;
  for (let k = 0; k < 20; k++) {
    const w = [0, 1, 2].map((i) => c[i][0] * v[0] + c[i][1] * v[1] + c[i][2] * v[2]);
    eig = Math.hypot(w[0], w[1], w[2]);
    if (eig < 1e-12) break;
    v = w.map((x) => x / eig);
  }
  return { det: Math.abs(det), eig };
}

export function extractSkyline(rgba: Uint8ClampedArray | Uint8Array, width: number, height: number): Skyline {
  const W = width,
    H = height,
    N = W * H;
  // 明るさ（0〜255）を少しぼかしてから、変化の強さ（ソーベル）
  const L = new Float32Array(N);
  for (let i = 0; i < N; i++) L[i] = 0.299 * rgba[i * 4] + 0.587 * rgba[i * 4 + 1] + 0.114 * rgba[i * 4 + 2];
  const Lb = new Float32Array(N);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      let s = 0,
        n = 0;
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const yy = y + dy,
            xx = x + dx;
          if (yy < 0 || yy >= H || xx < 0 || xx >= W) continue;
          s += L[yy * W + xx];
          n++;
        }
      Lb[y * W + x] = s / n;
    }
  const g = new Float32Array(N);
  for (let y = 1; y < H - 1; y++)
    for (let x = 1; x < W - 1; x++) {
      const i = y * W + x;
      const gx = Lb[i - W + 1] + 2 * Lb[i + 1] + Lb[i + W + 1] - Lb[i - W - 1] - 2 * Lb[i - 1] - Lb[i + W - 1];
      const gy = Lb[i + W - 1] + 2 * Lb[i + W] + Lb[i + W + 1] - Lb[i - W - 1] - 2 * Lb[i - W] - Lb[i - W + 1];
      g[i] = Math.hypot(gx, gy);
    }
  const border = (t: number, out: Int32Array) => {
    for (let x = 0; x < W; x++) {
      let b = H;
      for (let y = 1; y < H - 1; y++)
        if (g[y * W + x] > t) {
          b = y;
          break;
        }
      out[x] = b;
    }
  };
  // しきい値を試す（5〜600、対数できざむ）。空と地面の色のばらつきが小さいほどよい
  const b = new Int32Array(W),
    best = new Int32Array(W);
  let bestJ = -Infinity;
  const gamma = 2;
  for (let k = 0; k < 36; k++) {
    const t = 5 * Math.pow(120, k / 35);
    border(t, b);
    const ss = [0, 0, 0],
      gs = [0, 0, 0];
    const sq = [0, 1, 2].map(() => [0, 0, 0]),
      gq = [0, 1, 2].map(() => [0, 0, 0]);
    let ns = 0,
      ng = 0;
    for (let y = 0; y < H; y += 2)
      for (let x = 0; x < W; x += 2) {
        const i = (y * W + x) * 4;
        const c = [rgba[i], rgba[i + 1], rgba[i + 2]];
        const sky = y < b[x];
        const S = sky ? ss : gs,
          Q = sky ? sq : gq;
        for (let p = 0; p < 3; p++) {
          S[p] += c[p];
          for (let q = 0; q < 3; q++) Q[p][q] += c[p] * c[q];
        }
        if (sky) ns++;
        else ng++;
      }
    // 空がほとんどない・全部空、は選ばない
    if (ns < N / 4 / 20 || ng < N / 4 / 20) continue;
    const s = covStats(ss, sq, ns),
      gr = covStats(gs, gq, ng);
    const J = 1 / (gamma * s.det + gr.det + gamma * s.eig * s.eig + gr.eig * gr.eig + 1e-9);
    if (J > bestJ) {
      bestJ = J;
      best.set(b);
    }
  }
  if (bestJ === -Infinity) border(60, best);
  // なめらかにする：横 9 列の中央値。さらに横 41 列の中央値から大きく外れた列（雲の縁などで跳ねたところ）は自信なし
  const y = new Float32Array(W),
    conf = new Float32Array(W);
  const med = (src: ArrayLike<number>, x: number, r: number) => {
    const w: number[] = [];
    for (let d = -r; d <= r; d++) w.push(src[Math.min(W - 1, Math.max(0, x + d))]);
    w.sort((p, q) => p - q);
    return w[r];
  };
  for (let x = 0; x < W; x++) y[x] = med(best, x, 4);
  const jump = H * 0.06;
  for (let x = 0; x < W; x++) {
    // 自信：上の端からすぐ模様がある・下の端まで空、跳ねている、の列は使わない
    conf[x] = y[x] <= 2 || y[x] >= H - 3 || Math.abs(y[x] - med(y, x, 20)) > jump ? 0 : 1;
  }
  return { width: W, height: H, y, conf };
}
