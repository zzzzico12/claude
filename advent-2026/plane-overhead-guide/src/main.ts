import "./style.css";
import { mountAttribution } from "@advent/attribution";
import { compass } from "../lib/geo.js";
import type { Plane } from "../lib/overhead.js";
import { sources, sourcesEn } from "../lib/sources.js";
import { weatherWord } from "../lib/weather-word.js";
import { fmt, lang, switchLang, t } from "./i18n.js";

const $ = (id: string) => document.getElementById(id) as HTMLElement;
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const ja = lang === "ja";

document.documentElement.lang = lang;
document.title = t.title;
for (const [id, text] of [
  ["title", t.title],
  ["lead", t.lead],
  ["lang", t.switchTo],
  ["locate", t.locate],
  ["refresh", t.refresh],
  ["l-presets", t.presets],
  ["radar-note", t.radarNote],
  ["privacy", t.privacy],
] as const)
  $(id).textContent = text;
$("lang").onclick = () => switchLang(ja ? "en" : "ja");
mountAttribution($("attribution"), ja ? sources : sourcesEn, { lang });
if ("serviceWorker" in navigator && location.hostname !== "localhost") navigator.serviceWorker.register("/sw.js").catch(() => {});

// 空港の近くの、飛行機がよく通る場所（滑走路の延長線の下あたり）
const PRESETS: Record<string, [number, number]> = {
  haneda: [35.55, 139.84],
  itami: [34.76, 135.47],
  narita: [35.72, 140.43],
  fukuoka: [33.6, 130.47],
};
$("presets").innerHTML = Object.keys(PRESETS)
  .map((k) => `<button data-k="${k}" class="chip">${esc(t.presetNames[k])}</button>`)
  .join("");
$("presets")
  .querySelectorAll<HTMLButtonElement>("button")
  .forEach((b) => (b.onclick = () => load(...PRESETS[b.dataset.k!], t.presetNames[b.dataset.k!])));

// メーカーの名前（OpenSky の機種表は英語の大文字）
const MAKER_JA: Record<string, string> = {
  BOEING: "ボーイング",
  AIRBUS: "エアバス",
  EMBRAER: "エンブラエル",
  BOMBARDIER: "ボンバルディア",
  "DE HAVILLAND CANADA": "デ・ハビランド・カナダ",
  MITSUBISHI: "三菱",
  CESSNA: "セスナ",
  "AIRBUS HELICOPTERS": "エアバス・ヘリコプターズ",
  BELL: "ベル",
  KAWASAKI: "川崎",
};
const maker = (m?: string) => (m ? (ja ? (MAKER_JA[m] ?? titleCase(m)) : titleCase(m)) : "");
const titleCase = (s: string) => s.toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase());

let where: { lat: number; lon: number; label: string } | null = null;
let planes: Plane[] = [];
let timer: number | undefined;
let refreshes = 0;

async function load(lat: number, lon: number, label: string) {
  where = { lat, lon, label };
  refreshes = 0;
  await refresh();
}

async function refresh() {
  if (!where) return;
  clearTimeout(timer);
  $("status").textContent = t.loading;
  try {
    const r = await fetch(`/api/overhead?lat=${where.lat}&lon=${where.lon}`);
    const j = await r.json();
    if (!r.ok) throw new Error(j.error);
    planes = j.planes;
    const at = new Intl.DateTimeFormat(ja ? "ja-JP" : "en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit" }).format(new Date(j.time * 1000));
    $("status").textContent = `${where.label}：${t.updated(at, planes.length)}`;
    render();
  } catch (err) {
    $("status").textContent = (err as Error).message || t.error;
  }
  // 画面を開いているあいだ、30秒ごとに10回まで更新する（OpenSky の1日の上限を使いすぎないように）
  if (refreshes++ < 10 && !document.hidden) timer = window.setTimeout(refresh, 30_000);
}
$("refresh").onclick = () => {
  refreshes = 0;
  refresh();
};

$("locate").onclick = () => {
  $("status").textContent = t.locating;
  navigator.geolocation.getCurrentPosition(
    (p) => load(p.coords.latitude, p.coords.longitude, t.here),
    () => ($("status").textContent = t.geoDenied),
    { enableHighAccuracy: false, timeout: 15_000, maximumAge: 60_000 },
  );
};

// ---------- 空のレーダー（北が上。外の円が10km） ----------
function radar() {
  const R = 100;
  const rings = [2.5, 5, 7.5, 10].map((km) => `<circle r="${(km / 10) * R}" class="ring" />`).join("");
  const labels = [5, 10].map((km) => `<text x="3" y="${(-km / 10) * R + 9}" class="km">${km}km</text>`).join("");
  // 名前（便名）が重なるときは、低い機体の名前だけ出す。いちばん見えやすい機体は最後に描いて上に出す
  const placed: [number, number][] = [];
  const dots = planes
    .map((p, i) => {
      const r = (Math.min(p.groundKm, 10) / 10) * R;
      const a = (p.bearing * Math.PI) / 180;
      const x = Math.sin(a) * r,
        y = -Math.cos(a) * r;
      // 低いほど大きく（見えやすい）。3,000m で小さく、300m で大きく
      const size = p.altM == null ? 4 : Math.max(3.5, Math.min(9, 9 - (p.altM / 3000) * 5));
      const rot = p.track ?? 0;
      const free = placed.every(([px, py]) => Math.abs(px - x) > 24 || Math.abs(py - y) > 10);
      if (free) placed.push([x, y]);
      return `<g class="plane ${i === 0 ? "first" : ""}" data-i="${i}" transform="translate(${x.toFixed(1)} ${y.toFixed(1)})"><circle r="${size}" class="dot" /><path d="M0 ${-size - 7} L3 ${-size - 2} L-3 ${-size - 2} Z" class="dir" transform="rotate(${rot})" />${free ? `<text y="${size + 10}" class="cs">${esc(p.callsign || "?")}</text>` : ""}</g>`;
    })
    .reverse()
    .join("");
  $("radar").innerHTML = `${rings}${labels}<text y="${-R - 3}" class="n">${t.north}</text><circle r="4" class="me" /><text y="14" class="me-l">${esc(t.here)}</text>${dots}`;
  $("radar")
    .querySelectorAll<SVGGElement>(".plane")
    .forEach((g) => (g.onclick = () => document.querySelector(`[data-card="${g.dataset.i}"]`)?.scrollIntoView({ behavior: "smooth", block: "center" })));
}

// ---------- 飛行機のカード（低い順） ----------
function airportName(a: { ja?: string; name: string; iata?: string } | null, icao: string) {
  if (!a) return icao;
  return (ja ? a.ja : undefined) ?? a.name;
}

function card(p: Plane, i: number): string {
  const airline = p.airline ? ((ja ? p.airline.ja : p.airline.en) ?? p.airline.en ?? p.airline.ja ?? p.airline.code) : null;
  const no = p.callsign.replace(/^[A-Z]{3}/, "");
  const head = p.callsign ? (airline ? t.flight(airline, no) : p.callsign) : t.unknownFlight;
  const ac = p.aircraft;
  const type = ac ? [maker(ac.manufacturer), ac.model ?? ac.typecode].filter(Boolean).join(" ") : "";
  const kind = ac?.kind ? t.types[ac.kind[0]] : "";
  const route = p.route
    ? `<div class="route"><span>${esc(airportName(p.route.fromAirport, p.route.from))}<small>${esc(p.route.fromAirport?.iata ?? p.route.from)}</small></span><i>→</i><span>${esc(airportName(p.route.toAirport, p.route.to))}<small>${esc(p.route.toAirport?.iata ?? p.route.to)}</small></span></div>`
    : `<div class="route none">${t.noRoute}</div>`;
  const sky = [
    p.elevation != null ? t.inSky(compass(p.bearing, lang), Math.round(p.elevation)) : compass(p.bearing, lang),
    p.altM != null ? t.alt(fmt(Math.round(p.altM / 10) * 10)) : "",
    t.away(fmt(p.groundKm, 1)),
    p.speedKmh != null ? t.speed(fmt(Math.round(p.speedKmh))) : "",
    p.vrate != null && p.vrate > 1 ? t.climbing : p.vrate != null && p.vrate < -1 ? t.descending : "",
  ].filter(Boolean);
  const w = p.weather;
  const weather =
    w && p.route
      ? `<div class="wx"><b>${esc(t.weatherAt(airportName(p.route.toAirport, p.route.to)))}</b> ${esc(weatherWord(w, lang))}${w.tempC != null ? ` ${w.tempC}℃` : ""}${w.windMs != null && w.windDir != null ? ` · ${esc(t.windFrom(compass(w.windDir, lang), fmt(w.windMs, 1)))}` : ""} <small>${esc(t.observed(new Intl.DateTimeFormat(ja ? "ja-JP" : "en-GB", { hour: "2-digit", minute: "2-digit" }).format(new Date(w.time))))}</small></div>`
      : "";
  return `<li class="card ${i === 0 ? "first" : ""}" data-card="${i}">
  ${i === 0 ? `<span class="badge">${t.lowest}</span>` : ""}
  <div class="c-head"><b>${esc(head)}</b>${ac?.registration ? `<small>${esc(ac.registration)}</small>` : ""}</div>
  ${route}
  ${type ? `<div class="type">${esc(type)}${kind && kind !== t.types.L ? ` · ${esc(kind)}` : ""}</div>` : ""}
  <div class="pos">${sky.map((s) => `<span>${esc(s)}</span>`).join("")}</div>
  ${weather}
  <div class="ai"><button class="ghost" data-x="${i}">${t.explain}</button><div class="ai-out"></div></div>
</li>`;
}

function render() {
  radar();
  $("planes").innerHTML = planes.length ? planes.map(card).join("") : `<li class="empty">${t.none}</li>`;
  $("planes")
    .querySelectorAll<HTMLButtonElement>("[data-x]")
    .forEach((b) => (b.onclick = () => explain(Number(b.dataset.x), b)));
}

async function explain(i: number, btn: HTMLButtonElement) {
  const p = planes[i];
  const out = btn.nextElementSibling as HTMLElement;
  btn.disabled = true;
  out.innerHTML = `<p class="muted">${t.explaining}</p>`;
  try {
    const r = await fetch("/api/explain", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ icao24: p.icao24, lat: where!.lat, lon: where!.lon, lang }) });
    const j = await r.json();
    if (!r.ok) throw new Error(j.error);
    out.innerHTML =
      j.text
        .split(/\n+/)
        .map((x: string) => `<p>${esc(x)}</p>`)
        .join("") + `<p class="small">${j.unmatchedNumbers.length ? `<span class="warn">${esc(t.unmatched(j.unmatchedNumbers.join(", ")))}</span>` : `<span class="ok">${t.allMatched}</span>`}</p><p class="muted small">${t.limit}</p>`;
  } catch (err) {
    out.innerHTML = `<p class="warn">${esc((err as Error).message || t.error)}</p>`;
    btn.disabled = false;
  }
}

radar();
// ?at=haneda で、その空港の近くから始める（共有用）
const at = new URLSearchParams(location.search).get("at");
if (at && PRESETS[at]) load(...PRESETS[at], t.presetNames[at]);
