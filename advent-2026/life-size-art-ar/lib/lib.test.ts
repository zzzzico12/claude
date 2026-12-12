import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { check, parseNumber, regexDims, type Extracted } from "./dims.js";
import { buildPaintingGlb } from "./glb.js";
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

describe("サーバーで作る GLB（lib/glb.ts）", () => {
  const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 0xff, 0xd9]);
  const read = (glb: Uint8Array) => {
    const dv = new DataView(glb.buffer, glb.byteOffset, glb.byteLength);
    const jsonLen = dv.getUint32(12, true);
    const json = JSON.parse(new TextDecoder().decode(glb.subarray(20, 20 + jsonLen)));
    const bin = glb.subarray(20 + jsonLen + 8);
    const f32 = (acc: number) => {
      const a = json.accessors[acc],
        v = json.bufferViews[a.bufferView];
      return new Float32Array(bin.slice(v.byteOffset, v.byteOffset + v.byteLength).buffer);
    };
    const u16 = (acc: number) => {
      const a = json.accessors[acc],
        v = json.bufferViews[a.bufferView];
      return new Uint16Array(bin.slice(v.byteOffset, v.byteOffset + v.byteLength).buffer);
    };
    return { dv, json, bin, f32, u16 };
  };
  const glb = buildPaintingGlb(53.4, 79.4, { bytes: jpeg, mime: "image/jpeg" });
  const { dv, json, bin, f32, u16 } = read(glb);

  it("GLB の形（ヘッダ・長さ・塊）", () => {
    expect(dv.getUint32(0, true)).toBe(0x46546c67);
    expect(dv.getUint32(8, true)).toBe(glb.byteLength);
    expect(glb.byteLength % 4).toBe(0);
    expect(json.buffers[0].byteLength).toBe(bin.byteLength);
  });
  it("実寸（モナ・リザ 53.4 × 79.4 cm、厚さ 2 cm、裏が z = 0）", () => {
    const all = [...f32(0), ...f32(4)];
    const ax = (k: number) => all.filter((_, i) => i % 3 === k);
    expect(Math.max(...ax(0)) - Math.min(...ax(0))).toBeCloseTo(0.534, 6);
    expect(Math.max(...ax(1)) - Math.min(...ax(1))).toBeCloseTo(0.794, 6);
    expect(Math.min(...ax(2))).toBeCloseTo(0, 6);
    expect(Math.max(...ax(2))).toBeCloseTo(DEPTH_M, 6);
  });
  it("三角形の向きが法線と同じ（外から見える）", () => {
    for (const [p, n, i] of [
      [0, 1, 3],
      [4, 5, 6],
    ]) {
      const pos = f32(p),
        nor = f32(n),
        idx = u16(i);
      for (let t = 0; t < idx.length; t += 3) {
        const P = (k: number) => [pos[idx[t + k] * 3], pos[idx[t + k] * 3 + 1], pos[idx[t + k] * 3 + 2]];
        const [a, b, c] = [P(0), P(1), P(2)];
        const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]],
          v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
        const cr = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
        const nn = [nor[idx[t] * 3], nor[idx[t] * 3 + 1], nor[idx[t] * 3 + 2]];
        expect(cr[0] * nn[0] + cr[1] * nn[1] + cr[2] * nn[2]).toBeGreaterThan(0);
      }
    }
  });
  it("表に絵（画像はそのまま埋め込む）", () => {
    expect(json.images[0].mimeType).toBe("image/jpeg");
    const v = json.bufferViews[json.images[0].bufferView];
    expect([...bin.subarray(v.byteOffset, v.byteOffset + v.byteLength)]).toEqual([...jpeg]);
    expect(json.materials[0].pbrMetallicRoughness.baseColorTexture.index).toBe(0);
  });
  it("three.js の形（paintingMesh）と同じ大きさ", () => {
    const m = paintingMesh(53.4, 79.4, null);
    m.geometry.computeBoundingBox();
    const bb = m.geometry.boundingBox!;
    expect(json.accessors[4].max[2]).toBeCloseTo(bb.max.z, 6);
    expect(json.accessors[4].min[0]).toBeCloseTo(bb.min.x, 6);
  });
});
