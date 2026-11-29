// 位置の計算：2点の距離・向き、見上げる角度。地球は半径 6371 km の球とする（10 km の範囲なら誤差は小さい）
export const EARTH_KM = 6371;
const rad = (d: number) => (d * Math.PI) / 180;
const deg = (r: number) => (r * 180) / Math.PI;

/** 2点の距離（km、大円） */
export function distanceKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const dLat = rad(lat2 - lat1),
    dLon = rad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_KM * Math.asin(Math.min(1, Math.sqrt(a)));
}

/** 1 から 2 を見た向き（度。北が0、時計回り） */
export function bearing(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const y = Math.sin(rad(lon2 - lon1)) * Math.cos(rad(lat2));
  const x = Math.cos(rad(lat1)) * Math.sin(rad(lat2)) - Math.sin(rad(lat1)) * Math.cos(rad(lat2)) * Math.cos(rad(lon2 - lon1));
  return (deg(Math.atan2(y, x)) + 360) % 360;
}

/** 見上げる角度（度。真上が90）。地面からの距離 km と高さ m から */
export function elevation(groundKm: number, altitudeM: number): number {
  return deg(Math.atan2(altitudeM / 1000, groundKm));
}

const DIR16 = {
  ja: ["北", "北北東", "北東", "東北東", "東", "東南東", "南東", "南南東", "南", "南南西", "南西", "西南西", "西", "西北西", "北西", "北北西"],
  en: ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW"],
};
/** 向き（度）を16方位の名前に */
export const compass = (d: number, lang: "ja" | "en") => DIR16[lang][Math.round(((d % 360) + 360) % 360 / 22.5) % 16];

/** 中心から半径 r km の円が入る四角（緯度・経度） */
export function bbox(lat: number, lon: number, r: number) {
  const dLat = deg(r / EARTH_KM);
  const dLon = deg(r / (EARTH_KM * Math.cos(rad(lat))));
  return { lamin: lat - dLat, lamax: lat + dLat, lomin: lon - dLon, lomax: lon + dLon };
}

/**
 * 点 p が、a から b への大円（まっすぐな航路）から、どれだけ離れているか（km）と、
 * a→b の向きに対して、p での a→b の向きと、飛行機の進む向きのずれ（度）を出す（経路のデータが合うかの確かめに使う）
 */
export function offRoute(a: [number, number], b: [number, number], p: [number, number]): { km: number; along: number } {
  const d13 = distanceKm(a[0], a[1], p[0], p[1]) / EARTH_KM;
  const t13 = rad(bearing(a[0], a[1], p[0], p[1]));
  const t12 = rad(bearing(a[0], a[1], b[0], b[1]));
  const xt = Math.asin(Math.sin(d13) * Math.sin(t13 - t12));
  const at = Math.acos(Math.cos(d13) / Math.cos(xt));
  return { km: Math.abs(xt) * EARTH_KM, along: (at * EARTH_KM) / distanceKm(a[0], a[1], b[0], b[1]) };
}
