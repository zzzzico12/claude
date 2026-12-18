import { describe, expect, it } from "vitest";
import { allowedNumbers, compare, distAtTime, facts, sections, timeAt, type Driver, type Session } from "./compare.js";

// 1 周 1000 m・刻み 100 m の小さなコース。A は一定の速さ、B はターン2 で 0.3 秒失う
const grid = (n: number) => Array.from({ length: n }, (_, i) => i);
const drv = (num: number, code: string, t: number[], brakes: [number, number][] = []): Driver => ({
  num,
  code,
  name: code,
  team: "T",
  color: "#ff0000",
  lap: t[t.length - 1],
  lapNumber: 1,
  q: 3,
  t,
  v: t.map(() => 200),
  thr: t.map(() => 100),
  brk: t.map(() => 0),
  gear: t.map(() => 7),
  rpm: t.map(() => 11000),
  drs: t.map(() => 0),
  sec: [null, null, null],
  brakes,
});
const tA = grid(11).map((i) => i * 1.0);
const tB = grid(11).map((i) => i * 1.0 + (i >= 6 ? 0.3 : 0));
const session: Session = {
  id: "test",
  title: "テスト",
  note: "",
  circuit: "X",
  date: "2026-12-13",
  length: 1000,
  step: 100,
  rotation: 0,
  xy: grid(11).map((i) => [i * 100, 0]),
  corners: [
    { n: 1, letter: "", s: 200 },
    { n: 2, letter: "", s: 550 },
    { n: 3, letter: "", s: 620 },
    { n: 4, letter: "", s: 850 },
  ],
  sectors: [],
  drivers: [],
  source: { openf1: "", multiviewer: "", fetched: "" },
};
const A = drv(1, "AAA", tA, [[180, 5]]);
const B = drv(2, "BBB", tB, [[200, 6]]);

describe("sections", () => {
  it("近いコーナーをまとめ、中間で区切る", () => {
    const s = sections(session);
    expect(s.map((x) => x.label)).toEqual(["ターン1", "ターン2〜3", "ターン4"]);
    expect(s[0].start).toBe(0);
    expect(s[0].end).toBe(375);
    expect(s[1].end).toBe(735);
    expect(s[2].end).toBe(1000);
  });
});

describe("compare", () => {
  it("区間のタイム差の合計が周回タイムの差になる", () => {
    const d = compare(session, A, B);
    const sum = d.reduce((x, y) => x + y.dt, 0);
    expect(sum).toBeCloseTo(B.lap - A.lap, 6);
    // 0.3 秒失ったのは 500〜600 m（ターン2〜3 の区間）
    expect(d[1].dt).toBeCloseTo(0.3, 6);
    expect(d[0].dt).toBeCloseTo(0, 6);
  });
  it("ブレーキの位置の差と、誤差より大きいか", () => {
    const d = compare(session, A, B);
    expect(d[0].brakeLater).toBe(20);
    expect(d[0].brakeSure).toBe(true);
    const B2 = drv(2, "BBB", tB, [[188, 6]]);
    expect(compare(session, A, B2)[0].brakeSure).toBe(false);
  });
});

describe("時刻と距離", () => {
  it("timeAt と distAtTime は逆の関係", () => {
    for (const s of [0, 123, 555, 999, 1000]) expect(distAtTime(session, B, timeAt(session, B, s))).toBeCloseTo(s, 6);
  });
});

describe("facts", () => {
  it("AI に渡す数字と、照合用の数字", () => {
    const f = facts(session, A, B);
    expect(f.totalGapSec).toBe(0.3);
    expect(f.sections[1].faster).toBe("AAA");
    expect(f.sections[1].gainSec).toBe(0.3);
    expect(f.sections[0].brake).toBe("BBB が 20 m 奥で踏み始めた");
    expect(allowedNumbers(f)).toContain(20);
  });
});
