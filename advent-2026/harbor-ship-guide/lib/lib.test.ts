import { describe, expect, it } from "vitest";
import { category, decodeEta, flagOf, navStatus } from "./ais.js";
import { bearingDeg, dirJa, distanceKm } from "./geo.js";
import { resolveDestination } from "./ports.js";
import { pickCall, route } from "./ships.js";
import type { RawPortCall } from "./digitraffic.js";

describe("船が送る行き先を港のコードに直す", () => {
  const code = (t: string) => resolveDestination(t).code;
  it("コードの書き方の揺れ", () => {
    expect(code("FIHEL")).toBe("FIHEL");
    expect(code("FI HEL")).toBe("FIHEL");
    expect(code("RU ULU")).toBe("RUULU");
  });
  it("名前の書き方の揺れ", () => {
    for (const t of ["UST LUGA", "UST-LUGA", "UST'-LUGA", "USTLUGA", "UST_LUGA"]) expect(code(t)).toBe("RUULU");
    for (const t of ["ST PETERSBURG", "ST.PETERSBURG", "SPB", "SANKT-PETERBURG"]) expect(code(t)).toBe("RULED");
    expect(code("HELSINKI")).toBe("FIHEL");
  });
  it("同じ名前は、ふつうのコード・国の手がかりを先に", () => {
    expect(code("STOCKHOLM")).toBe("SESTO");
    expect(code("BALTIMORE US")).toBe("USBAL");
  });
  it("矢印・航路は、最後の港を行き先に。航路も返す", () => {
    expect(code("SKAGEN>FIPOR")).toBe("FIPOR");
    const r = resolveDestination("SESTO-FILAN-FITKU");
    expect(r.kind === "port" && r.route).toEqual(["SESTO", "FILAN", "FITKU"]);
    expect(code("EEVAN<>FIHEL")).toBe("FIHEL");
  });
  it("港でないもの", () => {
    expect(resolveDestination("FOR ORDERS").kind).toBe("work");
    expect(resolveDestination("BALTIC SEA FOR ORDER").kind).toBe("work");
    expect(resolveDestination("FAIRWAY WORKS").kind).toBe("work");
    expect(resolveDestination("").kind).toBe("empty");
    expect(resolveDestination("UNKNOWN").kind).toBe("empty");
  });
});

describe("AIS の数字", () => {
  it("種類・状態・国", () => {
    expect(category(69)).toBe("passenger");
    expect(category(52)).toBe("tug");
    expect(category(84)).toBe("tanker");
    expect(navStatus(5).ja).toBe("係留中（岸壁）");
    expect(flagOf(230123456)).toBe("FI");
  });
  it("着く予定：月・日・時・分のビット。分からないものは null", () => {
    const now = Date.UTC(2026, 11, 5);
    const eta = (12 << 16) | (24 << 11) | (18 << 6) | 30;
    expect(new Date(decodeEta(eta, now)!).toISOString()).toBe("2026-12-24T18:30:00.000Z");
    expect(decodeEta(1596, now)).toBeNull(); // 月 0
    // 1月は来年
    expect(new Date(decodeEta((1 << 16) | (3 << 11), now)!).getUTCFullYear()).toBe(2027);
  });
});

describe("距離と方角", () => {
  it("ヘルシンキ → タリンはおよそ 80 km、南", () => {
    const d = distanceKm(60.167, 24.953, 59.437, 24.745);
    expect(d).toBeGreaterThan(78);
    expect(d).toBeLessThan(85);
    expect(dirJa(bearingDeg(60.167, 24.953, 59.437, 24.745))).toBe("南");
  });
});

describe("入港の届け出から、今の1件を選ぶ", () => {
  const now = Date.UTC(2026, 11, 5, 12);
  const iso = (h: number) => new Date(now + h * 3600_000).toISOString();
  const call = (id: number, port: string, d: { eta?: string; ata?: string; atd?: string }, prev = "EETLL", next = "EETLL"): RawPortCall => ({
    portCallId: id,
    portToVisit: port,
    prevPort: prev,
    nextPort: next,
    mmsi: 1,
    imoLloyds: 0,
    vesselName: "X",
    agentInfo: [],
    portAreaDetails: [{ eta: d.eta ?? null, etd: null, ata: d.ata ?? null, atd: d.atd ?? null, berthName: null, portAreaName: null }],
  });
  it("港にいる（着いた・まだ出ていない）を先に", () => {
    const c = pickCall([call(1, "FIHEL", { eta: iso(5) }), call(2, "FIHEL", { eta: iso(-2), ata: iso(-2) })], now);
    expect(c?.id).toBe(2);
    expect(c?.state).toBe("in");
    expect(route(c, null)).toEqual({ from: "EETLL", to: "EETLL", routeSource: "portcall" });
  });
  it("着いたまま残っている届け出は、船が港から遠ければ使わない", () => {
    const c = pickCall([call(2, "FIHEL", { eta: iso(-2), ata: iso(-2) }), call(3, "EETLL", { eta: iso(1) }, "FIHEL", "FIHEL")], now, { lat: 59.5, lon: 24.8 });
    expect(c?.state).toBe("to");
    expect(c?.port).toBe("EETLL");
  });
  it("届け出がなければ、船が送る行き先", () => {
    expect(route(null, "SESTO")).toEqual({ from: null, to: "SESTO", routeSource: "ais" });
  });
});
