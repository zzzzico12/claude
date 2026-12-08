// 座標の計算（世界メルカトルから緯度経度・距離・線の間引き・線の文字列化）

const A = 6378137.0,
  E = 0.0818191908426; // WGS84 の楕円の離心率

/** 世界メルカトル（EPSG:3395、楕円）の x, y（m）→ 経度・緯度 */
export function fromMercator3395(x: number, y: number): [number, number] {
  const lon = (x / A) * (180 / Math.PI);
  const t = Math.exp(-y / A);
  let phi = Math.PI / 2 - 2 * Math.atan(t);
  for (let k = 0; k < 10; k++) phi = Math.PI / 2 - 2 * Math.atan(t * ((1 - E * Math.sin(phi)) / (1 + E * Math.sin(phi))) ** (E / 2));
  return [lon, phi * (180 / Math.PI)];
}

/** 2 点の大圏距離（km）。点は [経度, 緯度] */
export function km(a: [number, number], b: [number, number]): number {
  const r = Math.PI / 180;
  const h = Math.sin(((b[1] - a[1]) * r) / 2) ** 2 + Math.cos(a[1] * r) * Math.cos(b[1] * r) * Math.sin(((b[0] - a[0]) * r) / 2) ** 2;
  return 2 * 6371.0088 * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function lineKm(pts: [number, number][]): number {
  let s = 0;
  for (let i = 1; i < pts.length; i++) s += km(pts[i - 1], pts[i]);
  return s;
}

/** 線を間引く（ダグラス・ポイカー。tol は度） */
export function simplify(pts: [number, number][], tol: number): [number, number][] {
  if (pts.length <= 2) return pts;
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const stack: [number, number][] = [[0, pts.length - 1]];
  while (stack.length) {
    const [s, e] = stack.pop()!;
    const [x1, y1] = pts[s],
      [x2, y2] = pts[e];
    const dx = x2 - x1,
      dy = y2 - y1,
      len = Math.hypot(dx, dy) || 1e-12;
    let best = -1,
      bi = -1;
    for (let i = s + 1; i < e; i++) {
      const d = Math.abs(dy * pts[i][0] - dx * pts[i][1] + x2 * y1 - y2 * x1) / len;
      if (d > best) {
        best = d;
        bi = i;
      }
    }
    if (best > tol) {
      keep[bi] = 1;
      stack.push([s, bi], [bi, e]);
    }
  }
  return pts.filter((_, i) => keep[i]);
}

/** Google の線の文字列化（1e-5 度）。[経度, 緯度] の並び */
export function encode(pts: [number, number][]): string {
  let out = "",
    plat = 0,
    plon = 0;
  const enc = (v: number) => {
    let s = v < 0 ? ~(v << 1) : v << 1;
    let r = "";
    while (s >= 0x20) {
      r += String.fromCharCode((0x20 | (s & 0x1f)) + 63);
      s >>= 5;
    }
    return r + String.fromCharCode(s + 63);
  };
  for (const [lon, lat] of pts) {
    const la = Math.round(lat * 1e5),
      lo = Math.round(lon * 1e5);
    out += enc(la - plat) + enc(lo - plon);
    plat = la;
    plon = lo;
  }
  return out;
}

export function decode(s: string): [number, number][] {
  const out: [number, number][] = [];
  let i = 0,
    lat = 0,
    lon = 0;
  const dec = () => {
    let r = 0,
      sh = 0,
      b: number;
    do {
      b = s.charCodeAt(i++) - 63;
      r |= (b & 0x1f) << sh;
      sh += 5;
    } while (b >= 0x20);
    return r & 1 ? ~(r >> 1) : r >> 1;
  };
  while (i < s.length) {
    lat += dec();
    lon += dec();
    out.push([lon / 1e5, lat / 1e5]);
  }
  return out;
}
