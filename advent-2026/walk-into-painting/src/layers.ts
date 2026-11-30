// 奥行きの境目を見つけるための画像処理

/** 横 rx・縦 ry の長方形の中の最小値。横と縦に分けて計算する */
export function erode(a: Float32Array, w: number, h: number, rx: number, ry: number): Float32Array {
  const t = new Float32Array(a.length),
    out = new Float32Array(a.length);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let m = Infinity;
      for (let k = Math.max(0, x - rx); k <= Math.min(w - 1, x + rx); k++) m = Math.min(m, a[y * w + k]);
      t[y * w + x] = m;
    }
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let m = Infinity;
      for (let k = Math.max(0, y - ry); k <= Math.min(h - 1, y + ry); k++) m = Math.min(m, t[k * w + x]);
      out[y * w + x] = m;
    }
  return out;
}
