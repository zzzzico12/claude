import { describe, expect, it } from "vitest";
import { findDates, withYear } from "./dates.js";
import { lookup, makeGazetteer } from "./gazetteer.js";
import { wordNumbers } from "./numwords.js";
import { quoteFound } from "./quote.js";
import { parseBook, roman } from "./text.js";
import { dropOutliers, fillDates, sortByDate, toStops, type Point } from "./voyage.js";

describe("本文", () => {
  it("ローマ数字", () => expect([roman("IV"), roman("XIX"), roman("XXI")]).toEqual([4, 19, 21]));
  it("章と段落に分ける", () => {
    const raw = "*** START x\n\nCHAPTER I\n\nST. JAGO\n\nPorto Praya--Ribeira\n\nFirst para\nline two.\n\nSecond para.\n\nCHAPTER II\n\nRIO\n\nsyn\n\nThird.\n*** END";
    const b = parseBook(raw);
    expect(b.map((c) => c.n)).toEqual([1, 2]);
    expect(b[0].title).toBe("ST. JAGO");
    expect(b[0].paragraphs.map((p) => p.text)).toEqual(["First para line two.", "Second para."]);
    expect(b[1].paragraphs[0].id).toBe("2-1");
  });
});

describe("日付", () => {
  it("いろいろな書き方", () => {
    const d = findDates("On the 16th of January, 1832, we anchored. April 8th.--Our party. In August, 1834 we sailed. July 5th, 1832--In the morning");
    expect(d.map((x) => [x.y, x.m, x.d])).toEqual([
      [1832, 1, 16],
      [0, 4, 8],
      [1834, 8, 0],
      [1832, 7, 5],
    ]);
  });
  it("年のない日付は前の年を引き継ぎ、月が戻れば次の年", () => {
    expect(withYear({ y: 0, m: 4, d: 8 }, { y: 1832, m: 1, d: 16 })).toEqual({ y: 1832, m: 4, d: 8 });
    expect(withYear({ y: 0, m: 2, d: 1 }, { y: 1832, m: 11, d: 1 })).toEqual({ y: 1833, m: 2, d: 1 });
  });
});

const pt = (o: Partial<Point>): Point => ({ pid: "1-1", chapter: 1, order: 1, name: "x", modern: "x", country: "", kind: "port", lat: 0, lon: 0, y: 1832, m: 1, d: 0, basis: "text", dateText: "", ...o });

describe("航路", () => {
  it("年月のない場所は、同じ章の前の場所の年月を引き継ぐ", () => {
    const ps = fillDates([pt({ order: 1, y: 1833, m: 5 }), pt({ order: 2, y: null, m: null })]);
    expect([ps[1].y, ps[1].m, ps[1].basis]).toEqual([1833, 5, "filled"]);
  });
  it("同じ月で片方に日がなければ本文の順", () => {
    const s = sortByDate([pt({ name: "b", order: 9, d: 8 }), pt({ name: "a", order: 2, d: 0 }), pt({ name: "c", order: 1, m: 2 })]);
    expect(s.map((p) => p.name)).toEqual(["a", "b", "c"]);
  });
  it("とげ（前後は近いのに、その場所だけ遠い）は外す。大洋を渡る区間は外さない", () => {
    const sea = [pt({ name: "A", lat: 0, lon: 0 }), pt({ name: "B", lat: 0, lon: 40 }), pt({ name: "C", lat: 0, lon: 80 })];
    expect(dropOutliers(sea).dropped).toEqual([]);
    const spike = [pt({ name: "A", lat: 0, lon: 0 }), pt({ name: "X", lat: 40, lon: 40 }), pt({ name: "C", lat: 0, lon: 1 })];
    expect(dropOutliers(spike).dropped.map((p) => p.name)).toEqual(["X"]);
  });
  it("近い場所（150 km・2 か月以内）は 1 つの寄港地に。名前は多く出てくる港・町", () => {
    const s = toStops([pt({ modern: "Rio", kind: "town", lat: -22.9, lon: -43.2 }), pt({ modern: "Corcovado", kind: "mountain", lat: -22.95, lon: -43.21 }), pt({ modern: "Rio", kind: "town", lat: -22.9, lon: -43.2, m: 2 }), pt({ modern: "Montevideo", lat: -34.9, lon: -56.2, m: 3 })]);
    expect(s.map((x) => [x.name, x.points.length])).toEqual([
      ["Rio", 3],
      ["Montevideo", 1],
    ]);
  });
});

describe("照合", () => {
  it("引用：そのまま・省略つきは OK、言い換えは NG", () => {
    const t = "The neighbourhood of Porto Praya, viewed from the sea, wears a desolate aspect.";
    expect(quoteFound("viewed from the sea, wears a desolate aspect", t)).toBe(true);
    expect(quoteFound("The neighbourhood of Porto Praya ... wears a desolate aspect", t)).toBe(true);
    expect(quoteFound("looks very desolate from the sea", t)).toBe(false);
  });
  it("英語のつづりの数と月の名前", () => {
    const n = wordNumbers("only fifty feet, about three hundred miles, twenty-four days, in December");
    expect(n).toEqual(expect.arrayContaining([50, 300, 24, 12]));
  });
  it("標本の採集地を、本文の地名の一覧で引く（長い名前を先に）", () => {
    const g = makeGazetteer([
      { names: ["Bahia"], lat: -13, lon: -38.5, modern: "Salvador" },
      { names: ["Bahia Blanca"], lat: -38.7, lon: -62.3, modern: "Bahía Blanca" },
    ]);
    expect(lookup(g, "Bahia Blanca, Patagonia; S. Amer:")?.modern).toBe("Bahía Blanca");
    expect(lookup(g, "Bahia, S. America")?.modern).toBe("Salvador");
    expect(lookup(g, "Sans localité précise")).toBeNull();
  });
});
