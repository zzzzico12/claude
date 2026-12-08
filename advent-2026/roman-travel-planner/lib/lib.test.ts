import { describe, expect, it } from "vitest";
import { decode, encode, fromMercator3395, km, simplify } from "./geo.js";
import { adjacency, route, type GraphData } from "./route.js";
import { landDays, PORT_WAIT_DAYS, seaDays } from "./speeds.js";

describe("geo", () => {
  it("EPSG:3395 の座標を経緯度に戻す（ローマ）", () => {
    // ローマ（12.4964, 41.9028）を楕円体メルカトルにした値
    const [lon, lat] = fromMercator3395(1391092.885, 5117885.574);
    expect(lon).toBeCloseTo(12.4964, 4);
    expect(lat).toBeCloseTo(41.9028, 4);
  });
  it("ローマ〜ロンドンはおよそ 1,430 km", () => {
    expect(km([12.4964, 41.9028], [-0.1276, 51.5072])).toBeGreaterThan(1400);
    expect(km([12.4964, 41.9028], [-0.1276, 51.5072])).toBeLessThan(1460);
  });
  it("線の文字列化は元に戻る（1e-5 度）", () => {
    const line: [number, number][] = [
      [12.49641, 41.90278],
      [12.5, 41.8],
      [-0.12763, 51.50722],
    ];
    const back = decode(encode(line));
    back.forEach(([x, y], i) => {
      expect(x).toBeCloseTo(line[i][0], 5);
      expect(y).toBeCloseTo(line[i][1], 5);
    });
  });
  it("間引きは端を残す", () => {
    const line: [number, number][] = [
      [0, 0],
      [0.5, 0.00001],
      [1, 0],
    ];
    expect(simplify(line, 0.001)).toEqual([
      [0, 0],
      [1, 0],
    ]);
  });
});

describe("speeds", () => {
  it("徒歩 30 km は 1 日、坂 10% なら 1.3 日", () => {
    expect(landDays(30, 0, "walk")).toBeCloseTo(1);
    expect(landDays(30, 10, "walk")).toBeCloseTo(1.3);
  });
  it("早馬は坂で遅くならない", () => {
    expect(landDays(75, 10, "courier")).toBeCloseTo(1);
  });
  it("船は 150 km で 1 日", () => {
    expect(seaDays(150)).toBeCloseTo(1);
  });
});

describe("route", () => {
  // 0 —(300 km)— 1 —(300 km)— 2、港 0 と 2 を 300 km の航路で
  const g: GraphData = {
    nodes: [
      [0, 0],
      [1, 0],
      [2, 0],
    ],
    edges: [
      [0, 1, 300, 0, 0, 0, 0, 1],
      [1, 2, 300, 0, 0, 0, 0, 1],
    ],
    geoms: ["", ""],
    names: [""],
    ports: { a: { node: 0, name: "A", ja: "A", lon: 0, lat: 0 }, b: { node: 2, name: "B", ja: "B", lon: 2, lat: 0 } },
    lanes: [["a", "b", 300]],
  };
  it("陸だけなら 600 km を徒歩で 20 日", () => {
    const r = route(g, adjacency(g, false), 0, 2, "walk")!;
    expect(r.days).toBeCloseTo(20);
    expect(r.km).toBe(600);
    expect(r.steps.map((s) => s.kind)).toEqual(["land", "land"]);
  });
  it("船を使うと 2 日＋港で待つ 1 日", () => {
    const r = route(g, adjacency(g, true), 0, 2, "walk")!;
    expect(r.days).toBeCloseTo(seaDays(300) + PORT_WAIT_DAYS);
    expect(r.steps).toHaveLength(1);
    expect(r.steps[0].kind).toBe("sea");
  });
  it("早馬なら陸のほうが船より速いことも", () => {
    const r = route(g, adjacency(g, true), 0, 2, "courier")!;
    // 600/75 = 8 日 ＞ 3 日なので船
    expect(r.steps[0].kind).toBe("sea");
    const r2 = route(g, adjacency(g, false), 0, 1, "courier")!;
    expect(r2.days).toBeCloseTo(4);
  });
  it("つながっていなければ null", () => {
    const g2: GraphData = { ...g, edges: [g.edges[0]], lanes: [] };
    expect(route(g2, adjacency(g2, true), 0, 2, "walk")).toBeNull();
  });
});
