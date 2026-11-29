import { describe, expect, it } from "vitest";
import { monthsAround, type Occurrence } from "./gbif.js";
import { bestKept, candidates } from "./result.js";

describe("前後1か月", () => {
  it("年をまたぐ", () => {
    expect(monthsAround(12)).toEqual([11, 12, 1]);
    expect(monthsAround(1)).toEqual([12, 1, 2]);
    expect(monthsAround(6)).toEqual([5, 6, 7]);
  });
});

describe("候補の絞り込み", () => {
  const labels: [string, string, string, string][] = [
    ["Horornis diphone", "Japanese Bush Warbler", "ウグイス", "Aves"],
    ["Turdus philomelos", "Song Thrush", "ウタツグミ", "Aves"],
    ["Rana japonica", "Japanese Brown Frog", "ニホンアカガエル", "Amphibia"],
    ["Corvus macrorhynchos", "Large-billed Crow", "ハシブトガラス", "Aves"],
    ["Unknown bird", "", "", "Aves"],
  ];
  const keys = { "Horornis diphone": 1, "Turdus philomelos": 2, "Corvus macrorhynchos": 4 };
  const occ: Occurrence = { counts: new Map([[1, 120], [4, 30]]), total: 1000, deg: 0.5, months: [3, 4, 5] };

  it("記録がある鳥は残し、ない鳥・鳥以外は外し、番号がない鳥は残す", () => {
    const cs = candidates([0.3, 0.9, 0.8, 0.05, 0.2], labels, keys, occ);
    expect(cs.map((c) => [c.sci, c.status])).toEqual([
      ["Turdus philomelos", "no-record"],
      ["Rana japonica", "not-bird"],
      ["Horornis diphone", "kept"],
      ["Unknown bird", "no-key"],
    ]);
    // 確からしさ 0.1 未満（ハシブトガラス 0.05）は出さない
    expect(bestKept(cs)?.sci).toBe("Horornis diphone");
    expect(cs.find((c) => c.sci === "Horornis diphone")?.records).toBe(120);
  });

  it("学名が違っても、追加の番号に記録があれば残す（シジュウカラ：GBIF は Parus minor）", () => {
    const cs = candidates([0, 0.9, 0, 0, 0], labels, keys, { ...occ, counts: new Map([[99, 7]]) }, undefined, 20, { "Turdus philomelos": [99] });
    expect(cs[0].status).toBe("kept");
    expect(cs[0].records).toBe(7);
  });

  it("GBIF に聞けなかったときは、鳥はすべて残す", () => {
    const cs = candidates([0.3, 0.9, 0.8, 0.05, 0.2], labels, keys, null);
    expect(bestKept(cs)?.sci).toBe("Turdus philomelos");
  });
});
