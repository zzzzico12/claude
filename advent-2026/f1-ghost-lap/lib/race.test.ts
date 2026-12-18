import { describe, expect, it } from "vitest";
import { cleanLaps, gapSeries, summary, swaps, type Race, type RaceDriver } from "./race.js";

const drv = (num: number, end: (number | null)[], pits: number[] = []): RaceDriver => ({
  num,
  code: `D${num}`,
  name: "",
  team: "",
  color: "#888888",
  finish: null,
  status: "完走",
  laps: end.length,
  duration: null,
  gapToLeader: null,
  end,
  lapTime: end.map((t, i) => (t == null || i === 0 || end[i - 1] == null ? null : t - end[i - 1]!)),
  pos: end.map(() => 1),
  pits: pits.map((lap) => ({ lap, lane: 22 })),
});
const race = (drivers: RaceDriver[], neutral: Race["neutral"] = []): Race => ({ id: "x", title: "", date: "", laps: 6, neutral, drivers, source: { openf1: "", fetched: "" } });

describe("決勝", () => {
  it("差は同じ周を終えた時刻の差。走っていない周は null", () => {
    const A = drv(1, [90, 180, 270]),
      B = drv(2, [91, 182, null]);
    expect(gapSeries(A, B)).toEqual([1, 2, null]);
  });
  it("入れ替わりは、ピットの周ならピット、SC の周なら SC、それ以外はコース上", () => {
    const A = drv(1, [90, 180, 295, 385, 475, 565], [3]);
    const B = drv(2, [91, 182, 273, 364, 470, 560]);
    const r = race([A, B], [{ kind: "SC", from: 5, to: 5 }]);
    const w = swaps(r, A, B);
    expect(w.map((x) => [x.lap, x.ahead, x.why])).toEqual([[3, "b", "pit"]]);
    const C = drv(3, [91, 182, 273, 364, 476, 566]);
    const A2 = drv(1, [90, 180, 270, 365, 475, 565]);
    expect(swaps(race([A2, C], [{ kind: "SC", from: 5, to: 5 }]), A2, C).map((x) => [x.lap, x.why])).toEqual([
      [4, "track"],
      [5, "neutral"],
    ]);
  });
  it("ふつうの周はピットの周・出た周・中立の周・1 周目を除く", () => {
    const A = drv(1, [90, 180, 300, 400, 490, 580], [3]);
    const r = race([A], [{ kind: "VSC", from: 6, to: 6 }]);
    expect(cleanLaps(r, A).map((x) => x.lap)).toEqual([2, 5]);
    expect(summary(r, A).stops).toEqual([3]);
  });
});
