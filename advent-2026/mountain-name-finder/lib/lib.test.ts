import { describe, expect, it } from "vitest";
import { hfovFrom35mm, match, placeLabels } from "./match.js";
import { azDist, drop, elevAngle, panorama, skyAt, visiblePeaks, type Dem, type Peak } from "./panorama.js";
import { extractSkyline } from "./skyline.js";

// 平らな地面（0 m）の上に、円すいの山を2つ置いた小さな標高データ（0.01° きざみ）
function demWith(mountains: { lat: number; lon: number; h: number; r: number }[]): Dem {
  const lat0 = 35,
    lat1 = 36,
    lon0 = 138,
    lon1 = 139,
    step = 0.005;
  const rows = Math.round((lat1 - lat0) / step),
    cols = Math.round((lon1 - lon0) / step);
  const h = new Int16Array(rows * cols);
  for (let y = 0; y < rows; y++)
    for (let x = 0; x < cols; x++) {
      const lat = lat1 - (y + 0.5) * step,
        lon = lon0 + (x + 0.5) * step;
      let v = 0;
      for (const m of mountains) {
        const d = Math.hypot((lat - m.lat) * 111, (lon - m.lon) * 91);
        v = Math.max(v, m.h * Math.max(0, 1 - d / m.r));
      }
      h[y * cols + x] = Math.round(v);
    }
  return { lat0, lat1, lon0, lon1, rows, cols, step, h };
}

const A = { lat: 35.5, lon: 138.7, h: 3000, r: 12 }; // 東に
const B = { lat: 35.8, lon: 138.5, h: 2000, r: 8 }; // 北に
// 円すいだけだと、どこを拡大しても同じ「まっすぐな三角」に見え、画角と傾きが決まらない。東の山の右に肩（低い峰）を付ける
const S = { lat: 35.4, lon: 138.7, h: 2200, r: 5 };
const dem = demWith([A, B, S]);
const peaks: Peak[] = [
  { name: "東の山", lat: A.lat, lon: A.lon, ele: A.h, id: 1, wd: "Q1" },
  { name: "北の山", lat: B.lat, lon: B.lon, ele: B.h, id: 2, wd: "Q2" },
];
const here = { lat: 35.5, lon: 138.3 };

describe("見通しの計算", () => {
  it("地球の丸み：100 km 先は大気差を入れて約 683 m 下がる", () => {
    expect(drop(100_000)).toBeCloseTo(683, -1);
  });
  it("方位と距離", () => {
    const r = azDist(35.5, 138.3, 35.5, 138.7);
    expect(r.az).toBeGreaterThan(89);
    expect(r.az).toBeLessThan(91);
    expect(r.dist / 1000).toBeCloseTo(36.3, 0);
  });
  it("山並みの稜線は、山の方位で高く、山頂の仰角と合う", () => {
    const p = panorama(dem, here.lat, here.lon, { eye: 2, maxDist: 80_000 });
    const { az, dist } = azDist(here.lat, here.lon, A.lat, A.lon);
    expect(skyAt(p, az)).toBeCloseTo(elevAngle(A.h, p.eyeAlt, dist), 0);
    expect(skyAt(p, az)).toBeGreaterThan(skyAt(p, 180) + 2);
  });
  it("山頂は見える。手前の山に隠れた山頂は見えない", () => {
    const p = panorama(dem, here.lat, here.lon, { eye: 2, maxDist: 80_000 });
    expect(visiblePeaks(dem, p, peaks).map((v) => v.name).sort()).toEqual(["北の山", "東の山"]);
    // 東の山の真後ろ（さらに東）にある低い山頂は、東の山に隠れる
    const hidden: Peak = { name: "隠れた山", lat: 35.5, lon: 138.95, ele: 500, id: 3 };
    expect(visiblePeaks(dem, p, [hidden])).toEqual([]);
  });
});

describe("写真の稜線と照らし合わせ", () => {
  const DEG = Math.PI / 180;
  const p = panorama(dem, here.lat, here.lon, { eye: 2, maxDist: 80_000 });
  // 山並みから「写真」を作る：東（90°）を真ん中に、画角 40°、傾き 0.5°
  const W = 240,
    H = 160,
    az0 = 90,
    hfov = 40,
    tilt = 0.5;
  const F = W / 2 / Math.tan((hfov / 2) * DEG);
  const img = new Uint8ClampedArray(W * H * 4);
  for (let x = 0; x < W; x++) {
    const dx = x - W / 2;
    const sky = skyAt(p, az0 + Math.atan(dx / F) / DEG);
    for (let y = 0; y < H; y++) {
      const e = Math.atan((H / 2 - y) / Math.hypot(F, dx)) / DEG + tilt;
      const i = (y * W + x) * 4;
      const c = e > sky ? [150, 190, 235] : [70, 85, 80];
      img.set([...c, 255], i);
    }
  }
  it("空と山の境目を取り出せる", () => {
    const sk = extractSkyline(img, W, H);
    // 真ん中の列：山頂のあたりは、空との境目が上のほうにある
    expect(sk.y[W / 2]).toBeLessThan(sk.y[5]);
  });
  it("向き・画角・傾きを当て、写真の真ん中の山に名前を付ける", () => {
    const sk = extractSkyline(img, W, H);
    const fits = match(p, sk);
    const fit = fits[0];
    expect(Math.abs(fit.az - az0)).toBeLessThan(1.5);
    expect(Math.abs(fit.hfov - hfov) / hfov).toBeLessThan(0.1);
    const labels = placeLabels(fit, sk, visiblePeaks(dem, p, peaks));
    expect(labels.map((l) => l.name)).toEqual(["東の山"]);
    expect(Math.abs(labels[0].x - W / 2)).toBeLessThan(8);
  });
  it("焦点距離（35mm 判）から画角：24mm は約 74°、50mm は約 40°", () => {
    expect(hfovFrom35mm(24)).toBeCloseTo(73.7, 0);
    expect(hfovFrom35mm(50)).toBeCloseTo(39.6, 0);
  });
});

describe("山が見える場所", async () => {
  const { viewshed, visibleAt } = await import("./viewshed.js");
  // 低い山（1,000 m）の東に、高い壁（尾根 2,500 m、南北に長い）を置く。壁の東の、壁のすぐ裏は見えず、遠く離れれば見える
  const lat0 = 35,
    lat1 = 36,
    lon0 = 138,
    lon1 = 140,
    step = 0.01;
  const rows = Math.round((lat1 - lat0) / step),
    cols = Math.round((lon1 - lon0) / step);
  const h = new Int16Array(rows * cols);
  const P = { lat: 35.5, lon: 138.3, ele: 1000 };
  for (let y = 0; y < rows; y++)
    for (let x = 0; x < cols; x++) {
      const lat = lat1 - (y + 0.5) * step,
        lon = lon0 + (x + 0.5) * step;
      const dp = Math.hypot((lat - P.lat) * 111, (lon - P.lon) * 91);
      let v = P.ele * Math.max(0, 1 - dp / 6);
      if (Math.abs(lon - 138.6) < 0.02) v = Math.max(v, 2500); // 壁（山頂から東へ約 27 km）
      h[y * cols + x] = Math.round(v);
    }
  const d: Dem = { lat0, lat1, lon0, lon1, rows, cols, step, h };
  const v = viewshed(d, P);

  it("山の西側（さえぎるものなし）は見える", () => {
    expect(visibleAt(d, v, 35.5, 138.1)).toBe(true);
  });
  it("壁のすぐ裏（東）は見えない", () => {
    expect(visibleAt(d, v, 35.5, 138.7)).toBe(false);
  });
  it("範囲の外は分からない", () => {
    expect(visibleAt(d, v, 37, 138.5)).toBeNull();
  });
  it("360° の山並みの判定と、だいたい合う（壁の手前・西）", () => {
    for (const lon of [138.05, 138.15, 138.45, 138.5]) {
      const p = panorama(d, 35.5, lon, { azStep: 0.2 });
      const pano = visiblePeaks(d, p, [{ ...P, name: "山", id: 9 }]).length > 0;
      expect(visibleAt(d, v, 35.5, lon)).toBe(pano);
    }
  });
});
