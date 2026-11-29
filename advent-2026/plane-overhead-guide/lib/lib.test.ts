import { describe, expect, it } from "vitest";
import { unmatchedNumbers } from "./explain.js";
import { bbox, compass, distanceKm, elevation, offRoute } from "./geo.js";
import type { Metar } from "./metar.js";
import { weatherWord } from "./weather-word.js";

describe("位置の計算", () => {
  it("羽田〜伊丹の距離と向き", () => {
    // 羽田 35.5497, 139.7870 → 伊丹 34.7809, 135.4408：約 400 km、西南西
    expect(distanceKm(35.5497, 139.787, 34.7809, 135.4408)).toBeCloseTo(403, -1);
    expect(compass(255, "ja")).toBe("西南西");
    expect(compass(0, "en")).toBe("N");
  });
  it("見上げる角度：10 km 先・高さ 10 km なら 45°", () => {
    expect(elevation(10, 10_000)).toBeCloseTo(45, 5);
  });
  it("半径 10 km の四角", () => {
    const b = bbox(35, 139, 10);
    expect(b.lamax - b.lamin).toBeCloseTo(0.18, 2);
  });
  it("経路の線からのずれ：線の上なら 0", () => {
    expect(offRoute([35, 135], [35, 140], [35.02, 137.5]).km).toBeLessThan(5);
    expect(offRoute([35, 135], [35, 140], [36, 137.5]).km).toBeGreaterThan(100);
  });
});

describe("天気の一言", () => {
  const m = (cover: string | null, wx: string | null): Metar => ({ icao: "RJTT", time: "", tempC: 10, windDir: null, windMs: null, cover, wx, visKm: 10, raw: "" });
  it("雲の量と現象から", () => {
    expect(weatherWord(m("FEW", null), "ja")).toBe("晴れ");
    expect(weatherWord(m("OVC", null), "ja")).toBe("くもり");
    expect(weatherWord(m("BKN", "-SHRA"), "ja")).toBe("にわか雨");
    expect(weatherWord(m("OVC", "SN"), "en")).toBe("snow");
  });
});

describe("解説の数字の照合", () => {
  it("facts にない数字だけを返す", () => {
    const facts = { position: { altitudeM: 9330, speedKmh: 759 }, route: { remainingKm: 372 } };
    expect(unmatchedNumbers("高さ約9330メートル、時速約759キロ、あと約372キロ", facts)).toEqual([]);
    expect(unmatchedNumbers("あと約500キロ", facts)).toEqual(["500"]);
  });
});
