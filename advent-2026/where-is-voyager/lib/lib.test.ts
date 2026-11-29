import { describe, expect, it } from "vitest";
import { unmatchedNumbers } from "./ask.js";
import { parseDsn } from "./dsn.js";
import { bigKm, duration } from "./format.js";
import { dist, Path } from "./track.js";

describe("表示の形", () => {
  it("電波の時間と大きな距離", () => {
    expect(duration(86465, "ja")).toBe("1日1分");
    expect(duration(72400, "ja")).toBe("20時間7分");
    expect(duration(420, "en")).toBe("7 min");
    expect(bigKm(25_921_816_502, "ja")).toBe("259億 km");
    expect(bigKm(131_000_000, "en")).toBe("131 million km");
  });
});

describe("位置", () => {
  it("点のあいだは直線で補い、範囲の外は null", () => {
    const f = new Float32Array([0, 0, 0, 2, 0, 0]);
    const xyz = Buffer.from(f.buffer).toString("base64");
    const p = new Path({ start: 0, stepDays: 1, count: 2, xyz });
    expect(p.at(43_200_000)).toEqual([1, 0, 0]);
    expect(p.at(-1)).toBeNull();
    expect(dist([0, 0, 0], [3, 4, 0])).toBe(5);
  });
});

describe("答えの数字の照合", () => {
  const facts = { now: { distanceFromEarth: "259億 km", distanceFromEarthKm: 25920000000, distanceFromEarthAu: 173.3, oneWayRadioTime: "1日1分", movingAwayFromEarthKmPerSec: 21.1, asOf: "2026-11-28T23:49Z" } };
  it("「259億2000万km」は1つの数、日付と時刻は数えない", () => {
    expect(unmatchedNumbers("約259億2000万km（173.3 au）、毎秒21.1km。データは2026-11-28 23:49Z時点", facts)).toEqual([]);
    expect(unmatchedNumbers("約300億km", facts)).toEqual(["300億"]);
  });
});

describe("DSN Now", () => {
  it("局のあとのアンテナを読み、探査機ごとに受信・送信・電波の強さを出す", () => {
    const xml = `<dsn><station name="cdscc" friendlyName="Canberra" timeUTC="1" timeZoneOffset="0"/>
<dish name="DSS43" azimuthAngle="44" elevationAngle="30"><downSignal active="true" signalType="data" dataRate="40" band="X" power="-160" spacecraft="VGR1" spacecraftID="-31"/>
<target name="VGR1" id="31" uplegRange="25900000000" downlegRange="25900000000" rtlt="173000"/></dish>
<station name="mdscc" friendlyName="Madrid" timeUTC="1" timeZoneOffset="0"/>
<dish name="DSS54"><upSignal active="true" dataRate="0" power="18" spacecraft="VGR2" spacecraftID="-32"/><target name="VGR2" id="32" uplegRange="-1" downlegRange="-1" rtlt="-1"/></dish>
<timestamp>1795911418000</timestamp></dsn>`;
    const { links } = parseDsn(xml);
    expect(links).toHaveLength(2);
    expect(links[0]).toMatchObject({ craft: "voyager1", dish: "DSS-43", diameterM: 70, receiving: true, sending: false, powerDbm: -160, dataRate: 40, rtlt: 173000 });
    expect(links[0].station.ja).toBe("キャンベラ（オーストラリア）");
    expect(links[1]).toMatchObject({ craft: "voyager2", diameterM: 34, receiving: false, sending: true, rtlt: null });
  });
});
