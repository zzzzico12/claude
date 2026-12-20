import { describe, expect, it } from "vitest";
import { scriptShare } from "./greetings.js";
import { gcKm, legAt, localClock, people, sleighAt, slerp, timeline, type Run, type Stop } from "./data.js";

const stop = (id: number, lat: number, lon: number, tz: string, open: number, close: number): Stop => ({
  id, lat, lon, pop: 1000, children: 250, iso3: "XXX", country: "テスト国", name: `町${id}`, tz, utcOffset: 0, open, close, merged: 0,
});

describe("位置と時刻", () => {
  it("大圏距離と、大圏コースの途中の点", () => {
    expect(gcKm([0, 0], [0, 90])).toBeCloseTo(10007.5, 0);
    const [la, lo] = slerp([0, 0], [0, 90], 0.5);
    expect(la).toBeCloseTo(0, 6);
    expect(lo).toBeCloseTo(45, 6);
  });
  it("区間の時刻：前の地点で配ったら出て、着いて枠が開いていなければ待つ", () => {
    // 時速 6000 km = 100 km/分。北極 → 北緯 0 度（約 10008 km）
    const stops = [stop(0, 0, 0, "UTC", 200, 300)];
    const run: Run = { order: [0], arrive: [200], km: 0, late: [], depart: 50, back: 0, waitMin: 0 };
    const legs = timeline(run, stops, 6000);
    expect(legs[0].t1).toBeCloseTo(50 + 100.075, 2);
    expect(legs[0].deliver).toBe(200);
    expect(sleighAt(legs, 0).state).toBe("pole");
    expect(sleighAt(legs, 100).state).toBe("flying");
    expect(sleighAt(legs, 180).state).toBe("waiting");
    expect(legAt(legs, 250)).toBe(1); // 北極へ帰る区間
  });
  it("現地の時刻はタイムゾーンで出す", () => {
    const s = stop(0, 35.7, 139.7, "Asia/Tokyo", 0, 0);
    // 12/24 13:00 UTC = 東京 22:00
    expect(localClock(s, 13 * 60, 2026)).toEqual({ time: "22:00", day: "24日" });
  });
});

describe("人数の表し方", () => {
  it("億・万・人", () => {
    expect(people(203_000_000)).toBe("2.03億人");
    expect(people(4_560_000)).toBe("456万人");
    expect(people(8_900)).toBe("8,900人");
  });
});

describe("あいさつの文字の照合", () => {
  it("その言語の文字の割合", () => {
    expect(scriptShare("Feliz Navidad", "Latn")).toBe(1);
    expect(scriptShare("عيد ميلاد مجيد", "Arab")).toBe(1);
    expect(scriptShare("Eid Milad Majid", "Arab")).toBe(0);
    expect(scriptShare("メリークリスマス", "Jpan")).toBe(1);
    expect(scriptShare("圣诞快乐", "Hans")).toBe(1);
    expect(scriptShare("메리 크리스마스", "Kore")).toBe(1);
    expect(scriptShare("መልካም ገና", "Ethi")).toBe(1);
  });
});
