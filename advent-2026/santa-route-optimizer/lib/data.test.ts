import { describe, expect, it } from "vitest";
import { checkNumbers } from "@advent/ai";
import { checkComment, people } from "./commentary.js";
import { gcKm, legAt, localClock, sleighAt, slerp, timeline, type Run, type Stop } from "./data.js";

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

describe("実況の照合", () => {
  const facts = "地名：東京（日本）\n現地の時刻：12月24日 22:14\nこの地点の子ども：" + people(4_560_000) + "\n天気の予報：晴れ、気温5度";
  const chk = (t: string) => checkComment(t, facts, ["大阪", "日本", "東京"], (x, a) => checkNumbers(x, a, { relTol: 0 }));
  it("事実の数字・地名・天気だけなら通す", () => {
    expect(people(4_560_000)).toBe("456万人");
    expect(chk("東京に到着、22時14分。456万人の子どもに配ります！").ok).toBe(true);
    expect(chk("晴れた東京、気温5度です").ok).toBe(true);
  });
  it("桁区切りのカンマとマイナスの数も、事実どおりなら通す", () => {
    const f = "この地点の子ども：1,156万人\n天気の予報：くもり、気温-24度\n選んだ理由：このタイムゾーン（UTC-1）で最初の地点";
    const c = (t: string) => checkComment(t, f, [], (x, a) => checkNumbers(x, a, { relTol: 0 })).ok;
    expect(c("1,156万人の子どもたちへ")).toBe(true);
    expect(c("マイナス24度、UTC-1の一番乗り")).toBe(true);
    expect(c("-24度の寒さ")).toBe(true);
    expect(c("1,157万人へ")).toBe(false);
  });
  it("数字を変えた・ほかの地名・事実にない天気は外す", () => {
    expect(chk("東京で460万人に配ります").numbers).toEqual(["460万"]);
    expect(chk("大阪から東京へ").names).toEqual(["大阪"]);
    expect(checkComment("トナカイも元気", facts, ["カイ"], (x, a) => checkNumbers(x, a, { relTol: 0 })).names).toEqual([]);
    expect(chk("雪の東京です").weather).toEqual(["雪"]);
  });
});
