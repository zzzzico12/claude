import { describe, expect, it } from "vitest";
import { toPlane } from "./adsblol.js";
import { cellOf } from "./live.js";
import { unmatchedNumbers } from "./query.js";
import { resolveTypes } from "./types.js";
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

describe("adsb.lol の飛行機", () => {
  it("フィート・ノット・フィート/分を m・km/h・m/s に直す", () => {
    const p = toPlane({ hex: "71C374", flight: "ESR952  ", t: "B738", r: "HL8374", lat: 36.1758, lon: 134.0066, alt_baro: 32000, alt_geom: 32475, gs: 353.2, track: 237.84, baro_rate: -1000, seen_pos: 2 }, 1_796_304_708_504)!;
    expect(p.icao24).toBe("71c374");
    expect(p.callsign).toBe("ESR952");
    expect(p.altM).toBe(9898); // 32475 ft（GPS の高さ）
    expect(p.speedKmh).toBe(654); // 353.2 kt
    expect(p.track).toBe(238);
    expect(p.vrate).toBeCloseTo(-5.1, 1); // -1000 ft/min
    expect(p.typecode).toBe("B738");
    expect(p.time).toBe(1_796_304_707);
  });
  it("地上の飛行機・位置のない飛行機・ICAO でない番号は使わない", () => {
    expect(toPlane({ hex: "abc123", lat: 35, lon: 139, alt_baro: "ground" }, 0)).toBeNull();
    expect(toPlane({ hex: "abc123", alt_baro: 1000 }, 0)).toBeNull();
    expect(toPlane({ hex: "~2b1234", lat: 35, lon: 139, alt_baro: 1000 }, 0)).toBeNull();
  });
});

describe("見ているところの格子", () => {
  it("近くを見ている人は同じ格子になる", () => {
    expect(cellOf(35.5, 139.8)).toEqual(cellOf(35.9, 140.1));
    expect(cellOf(35.5, 139.8)).not.toEqual(cellOf(38.5, 139.8));
  });
  it("経度 180° をまたいでも -180〜180 に収める", () => {
    const [, lo] = cellOf(0, 179.9);
    expect(lo).toBeGreaterThanOrEqual(-180);
    expect(lo).toBeLessThanOrEqual(180);
  });
});

describe("機種の名前 → コード", () => {
  it("A380・787・コードそのもの", () => {
    expect([...resolveTypes(["A380"])]).toEqual(["A388"]);
    expect(resolveTypes(["787"])).toEqual(new Set(["B788", "B789", "B78X"]));
    expect([...resolveTypes(["B77W"])]).toEqual(["B77W"]);
  });
});
