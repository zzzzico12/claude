// 手元の確かめ用：adsb.lol の今の位置を OpenSky の形に直して、経路・機種・天気が引けるか見る（OpenSky のキーなしで試せる）
import { describe } from "../lib/overhead.js";
import { UA } from "../lib/route.js";

const [lat, lon] = [Number(process.argv[2] ?? 35.55), Number(process.argv[3] ?? 139.78)];
const j = (await (await fetch(`https://api.adsb.lol/v2/point/${lat}/${lon}/10`, { headers: { "User-Agent": UA } })).json()) as { ac: Record<string, unknown>[] };
const flying = j.ac.filter((a) => typeof a.alt_baro === "number" && a.lat != null).slice(0, 8);
for (const a of flying) {
  const p = await describe(
    { icao24: String(a.hex), callsign: String(a.flight ?? "").trim(), country: "", timePosition: null, lon: a.lon as number, lat: a.lat as number, baroAlt: (a.alt_baro as number) * 0.3048, onGround: false, speed: null, track: (a.track as number) ?? null, vrate: null, geoAlt: null, category: 0 },
    lat,
    lon,
  );
  console.log(
    `${p.callsign.padEnd(8)} ${String(a.t).padEnd(5)} ${(p.aircraft?.typecode ?? "?").padEnd(5)} ${p.aircraft?.registration ?? ""}  ${Math.round(p.altM ?? 0)}m ${p.groundKm.toFixed(1)}km  ${p.airline?.ja ?? p.airline?.en ?? ""}  ${p.route ? `${p.route.from}→${p.route.to}（航路から ${p.route.offKm?.toFixed(0)}km）` : "経路なし"}  ${p.weather ? `${p.weather.tempC}℃ ${p.weather.cover ?? ""} ${p.weather.wx ?? ""}` : ""}`,
  );
}
