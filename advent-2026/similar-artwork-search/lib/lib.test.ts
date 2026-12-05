import { describe, expect, it } from "vitest";
import { similarity, toInt8, topK, topKTo } from "./search.js";

// 3次元のベクトル4つ（長さ1を 127 倍した int8）
const v = new Int8Array([127, 0, 0, 90, 90, 0, 0, 127, 0, -127, 0, 0]);

describe("ベクトル検索", () => {
  it("内積 ÷ 127² がコサイン類似度になる", () => {
    expect(similarity(v, 3, 0, 0)).toBeCloseTo(1, 5);
    expect(similarity(v, 3, 0, 1)).toBeCloseTo(0.709, 2); // 45°
    expect(similarity(v, 3, 0, 2)).toBeCloseTo(0, 5);
    expect(similarity(v, 3, 0, 3)).toBeCloseTo(-1, 5);
  });
  it("似ている順に k 件。自分は入れない", () => {
    expect(topK(v, 3, 0, 2).map((h) => h.index)).toEqual([1, 2]);
    expect(topK(v, 3, 0, 10).map((h) => h.index)).toEqual([1, 2, 3]);
  });
  it("skip で除いたものは入れない（ほかの美術館の作品だけ、など）", () => {
    expect(topK(v, 3, 0, 2, (j) => j === 1).map((h) => h.index)).toEqual([2, 3]);
  });
  it("一覧にない絵（アップロード）のベクトルでも探せる。自分を除かない", () => {
    const q = toInt8([2, 0, 0]);
    expect(Array.from(q)).toEqual([127, 0, 0]);
    expect(topKTo(v, 3, q, 2).map((h) => h.index)).toEqual([0, 1]);
    expect(topKTo(v, 3, q, 1)[0].score).toBeCloseTo(1, 5);
  });
});
