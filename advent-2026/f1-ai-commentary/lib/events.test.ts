import { describe, expect, it } from "vitest";
import { checkLine, positionClaims } from "./commentary.js";
import { detectEvents } from "./events.js";
import { carsIn, rcCheck } from "./rc.js";
import { decodeCars, carAt, flagAt, indexRace, orderAt, pitLaneStarters, type Race } from "./race.js";

// 3 台・5 周の小さなレース：2 周目の途中で #2 が #1 を抜き、3 周目に SC
function mini(): Race {
  const lapsData: Race["lapsData"] = [];
  for (const n of [1, 2, 3]) for (let lap = 1; lap <= 5; lap++) lapsData.push([n, lap, lap === 1 ? null : (lap - 1) * 90 + n, 90, false]);
  return {
    id: "mini",
    title: "テスト",
    note: "",
    circuit: "X",
    date: "2026-01-01",
    laps: 5,
    step: 0.5,
    frameStart: -60,
    frames: 4,
    track: [
      [0, 0],
      [100, 0],
      [100, 100],
    ],
    drivers: [
      { num: 2, code: "VER", name: "Max", team: "A", color: "#00f", finish: 1, status: "完走", gapToLeader: null },
      { num: 1, code: "NOR", name: "Lando", team: "B", color: "#f80", finish: 2, status: "完走", gapToLeader: 1.234 },
      { num: 3, code: "LEC", name: "Charles", team: "C", color: "#f00", finish: 3, status: "完走", gapToLeader: 5 },
    ],
    cars: [{ num: 1, x: [10, 2, null, 5], y: [0, 0, null, 0] }],
    position: [
      [-100, 1, 1],
      [-100, 2, 2],
      [-100, 3, 3],
      [130, 2, 1],
      [130.4, 1, 2],
    ],
    intervals: [],
    lapsData,
    pits: [],
    raceControl: [
      [200, 3, "SafetyCar", null, null, "SAFETY CAR DEPLOYED"],
      [300, 4, "Flag", "CLEAR", null, "TRACK CLEAR"],
      [460, 5, "Flag", "CHEQUERED", null, "CHEQUERED FLAG"],
    ],
    weather: [],
    source: { openf1: "", fetched: "" },
  };
}

describe("race", () => {
  it("差分で詰めた位置をもどし、null のあとは絶対値", () => {
    const r = mini();
    const c = decodeCars(r).get(1)!;
    expect([...c.x].map((v) => (Number.isNaN(v) ? null : v))).toEqual([10, 12, null, 5]);
    expect(carAt(r, c, -59.75)).toEqual([11, 0]);
  });
  it("スタートの時点でコースから 12 m 以上離れている車を、ピットレーンからのスタートとみなす", () => {
    const r = mini();
    // 0.5 秒ごとの 5 コマを -1 秒から：-1, -0.5, 0, 0.5, 1（位置は差分で詰めてある）
    r.frameStart = -1;
    r.frames = 5;
    r.cars = [
      { num: 1, x: [10, 0, 0, 0, 0], y: [0, 0, 0, 0, 0] }, // コースの上
      { num: 3, x: [50, 0, 0, 0, 0], y: [20, 0, 0, -18, 0] }, // スタートの時点で 20 m 離れて止まり、0.5 秒後に合流
    ];
    const ps = pitLaneStarters(r);
    expect([...ps.keys()]).toEqual([3]);
    expect(ps.get(3)).toBe(0.5);
  });
  it("旗の状態と順位の並び", () => {
    const r = mini();
    expect(flagAt(r, 250)).toBe("SC");
    expect(flagAt(r, 310)).toBe("GREEN");
    expect(flagAt(r, 470)).toBe("CHEQUERED");
    expect(orderAt(indexRace(r), 140)).toEqual([2, 1, 3]);
  });
});

describe("events", () => {
  it("1.5 秒以内に届いた順位の更新をまとめ、首位の交代として見つける", () => {
    const ev = detectEvents(mini());
    const lead = ev.filter((e) => e.kind === "lead");
    expect(lead).toHaveLength(1);
    expect(lead[0].drivers).toEqual([2, 1]);
    expect(lead[0].summary).toContain("フェルスタッペンがノリスを抜いてトップに");
    expect(ev.some((e) => e.kind === "sc")).toBe(true);
    const fin = ev.find((e) => e.kind === "finish")!;
    expect(fin.facts.g2).toBe(1.2);
  });
  it("実況の数字と名前を出来事と照合する", () => {
    const r = mini();
    const ix = indexRace(r);
    const ev = detectEvents(r, ix);
    const fin = ev.find((e) => e.kind === "finish")!;
    expect(checkLine(r, ix, "フェルスタッペンが優勝、ノリスとの差は1.2秒！", [fin]).ok).toBe(true);
    expect(checkLine(r, ix, "ノリスとの差は1.5秒！", [fin]).numbers).toEqual(["1.5"]);
    const lead = ev.find((e) => e.kind === "lead")!;
    expect(checkLine(r, ix, "ルクレールも続く！", [lead]).names).toEqual(["ルクレール"]);
  });
  it("「N番手スタート」「2位と」は順位の主張として数えない", () => {
    const r = mini();
    const ix = indexRace(r);
    expect(positionClaims(r, ix, "ノリス、3番手スタートから2位！", 140, 140).map((p) => p.claim)).toEqual(["ノリス 2位"]);
    expect(positionClaims(r, ix, "ルクレールは2位と1.2秒差でゴール", 470, 470).map((p) => p.claim)).toEqual([]);
  });
});

describe("審判の文の訳", () => {
  const msg = "CAR 1 (NOR) TIME 1:28.123 DELETED - TRACK LIMITS AT TURN 4 LAP 3 14:02:11";
  it("もとの文の数字と車だけを使った訳は通す", () => {
    expect(carsIn(mini(), msg)).toEqual([1]);
    expect(carsIn(mini(), "LAPPED CAR MAY NOW OVERTAKE THE SAFETY CAR: 3")).toEqual([3]);
    expect(rcCheck(mini(), msg, "ノリスの3周目のタイム1分28秒123は、ターン4でコースの外に出たので消されました").ok).toBe(true);
  });
  it("数字を変えた訳・出てこない人の名前・用語集にない用語は外す", () => {
    expect(rcCheck(mini(), msg, "ノリスのタイム1分28秒124は消されました").reasons[0]).toContain("28.124");
    expect(rcCheck(mini(), msg, "フェルスタッペンのタイムは消されました").reasons[0]).toContain("フェルスタッペン");
    expect(rcCheck(mini(), msg, "ノリスのタイムは消されました", ["トラックリミット"]).ok).toBe(true);
    expect(rcCheck(mini(), msg, "ノリスのタイムは消されました", ["オーバーテイクモード"]).ok).toBe(false);
  });
});
