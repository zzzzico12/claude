import { describe, expect, it } from "vitest";
import { applyAffine, fitAffine, fitInverse, leaveOneOut, residuals, toMerc, fromMerc, type Gcp } from "./geo.js";
import { quoteFound, verify, type Material } from "./story.js";
import { statusAt } from "./wiki.js";
import { sheetYear } from "./year.js";

// 画素 → メルカトルが正確に 1 次式になる基準点を作る
function exactGcps(n: number): Gcp[] {
  const [X0, Y0] = toMerc([-73.99, 40.74]);
  return Array.from({ length: n }, (_, i) => {
    const x = 100 + 900 * ((i * 7) % n),
      y = 80 + 700 * ((i * 3) % n);
    return { px: [x, y] as [number, number], geo: fromMerc([X0 + 0.12 * x - 0.03 * y, Y0 - 0.02 * x - 0.11 * y]) };
  });
}

describe("位置合わせ", () => {
  it("1 次式を基準点から取り戻せる", () => {
    const g = exactGcps(6);
    const t = fitAffine(g)!;
    const p = applyAffine(t, [500, 400]);
    const [X0, Y0] = toMerc([-73.99, 40.74]);
    const want = fromMerc([X0 + 0.12 * 500 - 0.03 * 400, Y0 - 0.02 * 500 - 0.11 * 400]);
    expect(p[0]).toBeCloseTo(want[0], 9);
    expect(p[1]).toBeCloseTo(want[1], 9);
  });
  it("ずれのない基準点なら、1 つ外してもずれは 0", () => {
    const g = exactGcps(6);
    for (const d of [...residuals(g), ...leaveOneOut(g)]) expect(d).toBeLessThan(1e-3);
  });
  it("1 点だけ 20 m 動かすと、その点を外したときに大きくずれる", () => {
    const g = exactGcps(8);
    g[2] = { ...g[2], geo: [g[2].geo[0], g[2].geo[1] + 20 / 111_000] };
    const loo = leaveOneOut(g);
    expect(loo[2]).toBeGreaterThan(15);
  });
  it("逆向き（緯度経度 → 画素）で元の画素に戻る", () => {
    const g = exactGcps(6);
    const t = fitAffine(g)!,
      inv = fitInverse(g)!;
    const p = inv(applyAffine(t, [1234, 567]));
    expect(p[0]).toBeCloseTo(1234, 3);
    expect(p[1]).toBeCloseTo(567, 3);
  });
  it("基準点が 3 つ以下なら 1 つ外しの評価はしない", () => {
    expect(leaveOneOut(exactGcps(3))).toEqual([]);
  });
});

describe("地図の年", () => {
  it("巻の名前の年を使う", () => expect(sheetYear({ volume: "Atlas 108. Vol. 1, [1903?].", dates: ["1884 - 1936", "1903"] })).toBe(1903));
  it("範囲の年は使わない", () => expect(sheetYear({ volume: "Manhattan", dates: ["1884 - 1936", "1911"] })).toBe(1911));
  it("分からなければ null", () => expect(sheetYear({ volume: "Manhattan", dates: ["1884 - 1936"] })).toBeNull());
});

describe("地図の年にあったか", () => {
  it("今もある・今はない・まだない・前になくなった", () => {
    expect(statusAt({ built: 1902, gone: null }, 1911)).toBe("then-and-now");
    expect(statusAt({ built: 1880, gone: 1963 }, 1911)).toBe("then-only");
    expect(statusAt({ built: 1931, gone: null }, 1911)).toBe("after");
    expect(statusAt({ built: 1850, gone: 1900 }, 1911)).toBe("gone-before");
    expect(statusAt({ built: null, gone: null }, 1911)).toBe("unknown");
  });
});

describe("記事の本文からなくなったと読む", () => {
  it("閉鎖・取り壊しを拾い、取り壊されかけた・前身・ほかのものは拾わない", async () => {
    const { goneInText } = await import("./wiki.js");
    expect(goneInText("It opened on September 17, 1879, and closed on June 11, 1940.")).toBe(true);
    expect(goneInText("It was demolished in 1949.")).toBe(true);
    expect(goneInText("Though faced with demolition in 1958, public outcry led to its reuse.")).toBe(false);
    expect(goneInText("It dates back to the Eastern District High School, a defunct public high school.")).toBe(false);
    expect(goneInText("The other towers eventually were destroyed.")).toBe(false);
  });
});

describe("語りの照合", () => {
  const extract = 'The Flatiron Building opened in 1902. In its early days, it was sometimes called "Burnham\'s Folly".';
  const m: Material = { id: 1, title: "Flatiron Building", titleJa: null, dist: 2, status: "then-and-now", built: 1902, gone: null, kinds: [], extract, url: "" };
  it("引用：そのまま・省略つきは見つかる、言い換えは見つからない", () => {
    expect(quoteFound("opened in 1902", extract)).toBe(true);
    expect(quoteFound("The Flatiron Building ... sometimes called “Burnham's Folly”", extract)).toBe(true);
    expect(quoteFound("it was completed in 1902", extract)).toBe(false);
  });
  it("数字：材料にない年を見つける", () => {
    const r = verify(
      {
        headline: "1911 年の三角の街",
        sentences: [
          { text: "フラットアイアンビルは 1902 年に開業しました。", source: 1, quote: "opened in 1902" },
          { text: "1905 年に 22 階建てになりました。", source: 1, quote: "it was completed in 1905" },
        ],
      },
      [m],
      1911,
    );
    expect(r.badQuotes).toEqual([1]);
    expect(r.unmatchedNumbers).toEqual(["1905", "22"]);
  });
});
