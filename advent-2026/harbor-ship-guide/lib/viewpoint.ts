// 画面から送られた「見ている場所」を確かめる（なければヘルシンキ）
import type { Viewpoint } from "./ai.js";
import { PLACES } from "./places.js";

export function viewpoint(x: unknown): Viewpoint {
  const p = (x ?? {}) as { lat?: unknown; lon?: unknown; name?: unknown; port?: unknown };
  const lat = Number(p.lat),
    lon = Number(p.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
    const h = PLACES[0];
    return { lat: h.lat, lon: h.lon, name: h.name, port: h.port };
  }
  const name = typeof p.name === "string" ? p.name.slice(0, 40) : "見ている場所";
  const port = typeof p.port === "string" && /^[A-Z]{2}[A-Z0-9]{3}$/.test(p.port) ? p.port : undefined;
  return { lat, lon, name, port };
}
