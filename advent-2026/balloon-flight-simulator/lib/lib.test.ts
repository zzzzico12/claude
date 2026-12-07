import { describe, expect, it } from "vitest";
import { aim, densityRatio, descentRate, distAz, simulate, WEATHER_BALLOON } from "./sim.js";
import { LEVELS, WindField, windUrl } from "./wind.js";

// 作りものの風：どの点も同じ。高さ（気圧面）ごとの風速を関数で決める。風向は 270°（西から吹く＝東へ流れる）
const T0 = Date.UTC(2026, 11, 6, 0);
function fakeField(speedAt: (z: number) => number, dir = 270) {
  const zOf = (l: number) => 44_330.8 * (1 - Math.pow(l / 1013.25, 0.190263)); // 標準大気のおおよその高さ
  return new WindField({ kind: "forecast" }, async (url) => {
    const n = new URL(url).searchParams.get("latitude")!.split(",").length;
    const hours = 12;
    const time = Array.from({ length: hours }, (_, k) => T0 / 1000 + k * 3600);
    const hourly: Record<string, number[]> = { time, wind_speed_10m: time.map(() => speedAt(10)), wind_direction_10m: time.map(() => dir) };
    for (const l of LEVELS) {
      hourly[`geopotential_height_${l}hPa`] = time.map(() => zOf(l));
      hourly[`wind_speed_${l}hPa`] = time.map(() => speedAt(zOf(l)));
      hourly[`wind_direction_${l}hPa`] = time.map(() => dir);
    }
    return Array.from({ length: n }, () => ({ latitude: 0, longitude: 0, elevation: 0, hourly }));
  });
}

describe("風", () => {
  it("URL に気圧面 20 段と地上の風を入れる", () => {
    const u = windUrl({ kind: "forecast" }, [35, 35.5], [139, 139.5]);
    expect(u).toContain("latitude=35,35.5");
    expect(u).toContain("wind_speed_10hPa");
    expect(u).toContain("geopotential_height_1000hPa");
    expect(windUrl({ kind: "historical", start: "2026-11-10", end: "2026-11-10" }, [1], [2])).toContain("historical-forecast-api");
  });

  it("風向 270°（西風）は東向き、高さで補間する", async () => {
    const f = fakeField((z) => z / 1000); // 高さ 1 km ごとに 1 m/s
    await f.ensure(35.2, 139.2);
    const [u, v] = f.sample(35.2, 139.2, 12_000, T0 + 1800_000)!;
    expect(u).toBeCloseTo(12, 0);
    expect(Math.abs(v)).toBeLessThan(1e-6);
    // 持っていない場所は null
    expect(f.sample(40, 150, 1000, T0)).toBeNull();
  });
});

describe("気球", () => {
  it("空気の密度：海面 1、11 km で約 0.30、上空ほど速く落ちる", () => {
    expect(densityRatio(0)).toBeCloseTo(1, 3);
    expect(densityRatio(11_000)).toBeCloseTo(0.297, 2);
    expect(descentRate(WEATHER_BALLOON, 30_000)).toBeGreaterThan(5 * WEATHER_BALLOON.descent);
  });

  it("風なし：真上に上がって 100 分で割れ、同じ場所に落ちる", async () => {
    const r = await simulate(fakeField(() => 0), { lat: 35, lon: 139, alt: 0, t: T0 }, WEATHER_BALLOON);
    expect((r.burst.t - T0) / 60_000).toBeCloseTo(100, 0);
    expect(r.burst.alt).toBe(30_000);
    expect(distAz(35, 139, r.landing.lat, r.landing.lon).dist).toBeLessThan(1);
    expect(r.landing.alt).toBe(0);
  });

  it("どこでも 10 m/s の西風：東へ 10 m/s × 飛んでいた時間だけ流される", async () => {
    const r = await simulate(fakeField(() => 10), { lat: 35, lon: 139, alt: 0, t: T0 }, WEATHER_BALLOON);
    const sec = (r.landing.t - T0) / 1000;
    const d = distAz(35, 139, r.landing.lat, r.landing.lon);
    expect(d.dist / (10 * sec)).toBeCloseTo(1, 2);
    expect(d.az).toBeCloseTo(90, 0);
    expect(r.fastest.speed).toBeCloseTo(10, 5);
  });

  it("地面の高さで止まる：500 m の台地なら、海面より早く着く", async () => {
    const flat = await simulate(fakeField(() => 5), { lat: 35, lon: 139, alt: 0, t: T0 }, WEATHER_BALLOON);
    const high = await simulate(fakeField(() => 5), { lat: 35, lon: 139, alt: 0, t: T0 }, WEATHER_BALLOON, { ground: async (la) => la.map(() => 500) });
    expect(high.landing.alt).toBe(500);
    expect(high.landing.t).toBeLessThan(flat.landing.t);
  });

  it("ここに落としたい：どこでも 10 m/s の西風なら、放す場所は落としたい場所の真西（流される距離だけ）", async () => {
    const target = { lat: 35, lon: 140 };
    const r = await aim(fakeField(() => 10), target, T0, WEATHER_BALLOON, { ground: async (la) => la.map(() => 0) });
    const back = distAz(target.lat, target.lon, r.flight.launch.lat, r.flight.launch.lon);
    const sec = (r.flight.landing.t - T0) / 1000;
    expect(back.az).toBeCloseTo(270, 0);
    expect(back.dist / (10 * sec)).toBeCloseTo(1, 2);
    expect(r.miss).toBeLessThan(300);
    expect(r.flight.launch.t).toBe(T0);
  });
});
