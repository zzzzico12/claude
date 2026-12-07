import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { check, parseNumber, regexDims, type Extracted } from "./dims.js";
import { DEPTH_M, paintingMesh } from "./painting.js";

describe("数字を読む", () => {
  it("帯分数・小数・カンマ", () => {
    expect(parseNumber("41 5/16")).toBeCloseTo(41.3125, 6);
    expect(parseNumber("46.5")).toBe(46.5);
    expect(parseNumber("25 ½")).toBe(25.5);
    expect(parseNumber("141,5")).toBe(141.5);
    expect(parseNumber("abc")).toBeNull();
    expect(parseNumber("9 ft. 1 7/8")).toBeCloseTo(109.875, 6);
    expect(parseNumber("10 ft. 3 1/4 in.")).toBeCloseTo(123.25, 6);
  });
});

describe("寸法の検算", () => {
  const met = "Image: 41 5/16 × 18 5/16 in. (105 × 46.5 cm)\nOverall with mounting: 71 1/4 × 23 3/8 in. (181 × 59.4 cm)";
  const x = (o: Partial<Extracted>): Extracted => ({ id: "a", part: "Image", cm: null, inch: null, flat: true, ...o });
  it("cm と inch が合えば通る（cm を使う）", () => {
    const c = check(x({ cm: { h: "105", w: "46.5" }, inch: { h: "41 5/16", w: "18 5/16" } }), met)!;
    expect(c.ok).toBe(true);
    expect([c.heightCm, c.widthCm]).toEqual([105, 46.5]);
  });
  it("cm と inch がちがう部分のものだと通らない", () => {
    const c = check(x({ cm: { h: "181", w: "59.4" }, inch: { h: "41 5/16", w: "18 5/16" } }), met)!;
    expect(c.ok).toBe(false);
    expect(c.why.join()).toContain("合わない");
  });
  it("文章にない数字は通らない（AI が計算した数字など）", () => {
    const c = check(x({ cm: { h: "104.9", w: "46.5" } }), met)!;
    expect(c.ok).toBe(false);
  });
  it("inch だけなら換算する。平らな絵でなければ通らない", () => {
    const c = check(x({ inch: { h: "30", w: "25 1/2" } }), "30 × 25 1/2 in.")!;
    expect(c.heightCm).toBeCloseTo(76.2, 1);
    expect(check(x({ cm: { h: "105", w: "46.5" }, flat: false }), met)!.ok).toBe(false);
  });
  it("くらべる相手（正規表現）は最初の cm を取る", () => {
    expect(regexDims(met)).toEqual({ heightCm: 105, widthCm: 46.5 });
    expect(regexDims("height 42 cm x width 51 cm")).toEqual({ heightCm: 42, widthCm: 51 });
    expect(regexDims("76.2 × 64.8 cm (30 × 25 1/2 in.)")).toEqual({ heightCm: 76.2, widthCm: 64.8 });
  });
});

describe("絵の 3D モデル", () => {
  it("モナ・リザ（79.4 × 53.4 cm）は、幅 0.534 m・高さ 0.794 m・厚さ 2 cm。裏が z = 0", () => {
    const m = paintingMesh(53.4, 79.4, null);
    const b = new THREE.Box3().setFromObject(m);
    const s = b.getSize(new THREE.Vector3());
    expect(s.x).toBeCloseTo(0.534, 6);
    expect(s.y).toBeCloseTo(0.794, 6);
    expect(s.z).toBeCloseTo(DEPTH_M, 6);
    expect(b.min.z).toBeCloseTo(0, 6);
  });
});
