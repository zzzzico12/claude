// 位置合わせ（画像の画素 → 地図の座標）の計算と、そのずれの測り方
//
// Allmaps の「polynomial（1 次）」と同じく、画素 (x, y) から Web メルカトルの座標 (X, Y) への 1 次式（アフィン変換）を
// 基準点（GCP）から最小二乗で求める。評価では、基準点を 1 つずつ外して残りで式を作り、外した点がどれだけずれるか（m）を測る
export type Gcp = { px: [number, number]; geo: [number, number] };

const R = 6378137;
export const toMerc = ([lon, lat]: [number, number]): [number, number] => [
  (R * lon * Math.PI) / 180,
  R * Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)),
];
export const fromMerc = ([X, Y]: [number, number]): [number, number] => [
  (X / R) * (180 / Math.PI),
  (2 * Math.atan(Math.exp(Y / R)) - Math.PI / 2) * (180 / Math.PI),
];

/** 3×3 の連立一次方程式（ガウスの消去法） */
function solve3(A: number[][], b: number[]): number[] | null {
  const M = A.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < 3; c++) {
    let p = c;
    for (let r = c + 1; r < 3; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    if (Math.abs(M[p][c]) < 1e-12) return null;
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = 0; r < 3; r++) {
      if (r === c) continue;
      const f = M[r][c] / M[c][c];
      for (let k = c; k < 4; k++) M[r][k] -= f * M[c][k];
    }
  }
  return [M[0][3] / M[0][0], M[1][3] / M[1][1], M[2][3] / M[2][2]];
}

export type Affine = { ax: number[]; ay: number[] };

/** 画素 → メルカトルの 1 次式を最小二乗で求める（3 点以上） */
export function fitAffine(gcps: Gcp[]): Affine | null {
  if (gcps.length < 3) return null;
  // 数値を安定させるため、画素は平均を引いてから
  const mx = gcps.reduce((s, g) => s + g.px[0], 0) / gcps.length,
    my = gcps.reduce((s, g) => s + g.px[1], 0) / gcps.length;
  const AtA = [
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
  ];
  const AtX = [0, 0, 0],
    AtY = [0, 0, 0];
  for (const g of gcps) {
    const row = [1, g.px[0] - mx, g.px[1] - my];
    const [X, Y] = toMerc(g.geo);
    for (let i = 0; i < 3; i++) {
      for (let j = 0; j < 3; j++) AtA[i][j] += row[i] * row[j];
      AtX[i] += row[i] * X;
      AtY[i] += row[i] * Y;
    }
  }
  const ax = solve3(AtA, AtX),
    ay = solve3(AtA, AtY);
  if (!ax || !ay) return null;
  // 平均を引いた分を定数項に戻す
  return {
    ax: [ax[0] - ax[1] * mx - ax[2] * my, ax[1], ax[2]],
    ay: [ay[0] - ay[1] * mx - ay[2] * my, ay[1], ay[2]],
  };
}

export function applyAffine(t: Affine, [x, y]: [number, number]): [number, number] {
  return fromMerc([t.ax[0] + t.ax[1] * x + t.ax[2] * y, t.ay[0] + t.ay[1] * x + t.ay[2] * y]);
}

export function distM([lon1, lat1]: [number, number], [lon2, lat2]: [number, number]): number {
  const r = Math.PI / 180;
  const a = Math.sin(((lat2 - lat1) * r) / 2) ** 2 + Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin(((lon2 - lon1) * r) / 2) ** 2;
  return 2 * 6371008.8 * Math.asin(Math.sqrt(a));
}

/** 基準点に対する当てはまりのずれ（m）。fit に使った点そのもの */
export function residuals(gcps: Gcp[]): number[] {
  const t = fitAffine(gcps);
  return t ? gcps.map((g) => distM(applyAffine(t, g.px), g.geo)) : [];
}

/** 1 つ外して残りで式を作り、外した点のずれ（m）。基準点が 4 つ以上の地図だけ */
export function leaveOneOut(gcps: Gcp[]): number[] {
  if (gcps.length < 4) return [];
  const out: number[] = [];
  for (let i = 0; i < gcps.length; i++) {
    const t = fitAffine(gcps.filter((_, j) => j !== i));
    if (t) out.push(distM(applyAffine(t, gcps[i].px), gcps[i].geo));
  }
  return out;
}

/** 地図の 1 画素が地上で何 m か（式の拡大率から） */
export function metersPerPixel(t: Affine, latDeg: number): number {
  const sx = Math.hypot(t.ax[1], t.ay[1]),
    sy = Math.hypot(t.ax[2], t.ay[2]);
  return ((sx + sy) / 2) * Math.cos((latDeg * Math.PI) / 180);
}

export function median(a: number[]): number {
  if (!a.length) return NaN;
  const s = [...a].sort((x, y) => x - y);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
export function quantile(a: number[], q: number): number {
  if (!a.length) return NaN;
  const s = [...a].sort((x, y) => x - y);
  return s[Math.min(s.length - 1, Math.floor(q * s.length))];
}

/** 逆向き（緯度経度 → 画素）の 1 次式。古地図の画像から、ある場所のまわりを切り出すのに使う */
export function fitInverse(gcps: Gcp[]): ((lonlat: [number, number]) => [number, number]) | null {
  // 地図の座標（メルカトル）を画素とみなして、同じ最小二乗を使う
  const swapped: Gcp[] = gcps.map((g) => ({ px: toMerc(g.geo), geo: fromMerc(g.px) }));
  const t = fitAffine(swapped);
  if (!t) return null;
  return (ll) => toMerc(applyAffine(t, toMerc(ll)));
}
