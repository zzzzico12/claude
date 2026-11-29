import "./style.css";
import { mountAttribution } from "@advent/attribution";
import * as THREE from "three";
import type { Flight } from "../lib/flight.js";
import { sources, sourcesEn } from "../lib/sources.js";
import { weatherWord } from "../lib/weather-word.js";
import { Globe, latLon, xyz, type GlobePlane } from "./globe.js";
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
  ["refresh", t.refresh],
  ["l-trail", t.legendTrail],
  ["l-future", t.legendFuture],
  ["globe-note", t.globeNote],
  ["live", t.live],
] as const)
  $(id).textContent = text;
$("lang").onclick = () => switchLang(ja ? "en" : "ja");
mountAttribution($("attribution"), ja ? sources : sourcesEn, { lang });
if ("serviceWorker" in navigator && location.hostname !== "localhost") navigator.serviceWorker.register("/sw.js").catch(() => {});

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
const titleCase = (s: string) => s.toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase());
const maker = (m?: string) => (m ? (ja ? (MAKER_JA[m] ?? titleCase(m)) : titleCase(m)) : "");
const airportName = (a: { ja?: string; name: string } | null, icao: string) => (a ? ((ja ? a.ja : undefined) ?? a.name) : icao);

// ---------- 地球儀（世界中の飛行機） ----------
const globe = new Globe($("globe"));
fetch("/data/coast.json")
  .then((r) => r.json())
  .then((l) => globe.setCoast(l))
  .catch(() => {});

let worldTimer: number | undefined;
/** 世界中の位置は全員で使い回して2分ごとに取り直すので、画面も2分ごとに聞く */
const WORLD_MS = 120_000;
let first = true;

async function loadWorld() {
  clearTimeout(worldTimer);
  try {
    const r = await fetch("/api/world");
    const j = await r.json();
    if (!r.ok) throw new Error(j.error);
    const airports = j.airports as Record<string, [number, number, string, string]>;
    const list: GlobePlane[] = (j.planes as [string, string, number, number, number | null, number | null, number | null, number | null][]).map(([icao24, callsign, lat, lon, altM, track, speedKmh]) => {
      const rt = j.routes[icao24] as [string, string] | undefined;
      const d = rt ? airports[rt[1]] : undefined;
      return { icao24, callsign, lat, lon, altM, track, speedKmh, dest: d ? { lat: d[0], lon: d[1] } : undefined, trail: j.trails[icao24] };
    });
    globe.setPlanes(list, j.time);
    const at = new Intl.DateTimeFormat(ja ? "ja-JP" : "en-GB", { hour: "2-digit", minute: "2-digit" }).format(new Date(j.time * 1000));
    $("status").textContent = t.worldStatus(fmt(list.length), fmt(Object.keys(j.routes).length), at);
    // ?plane=<icao24>（共有用）：その飛行機を選んで開く
    const want = new URLSearchParams(location.search).get("plane");
    if (first && want) {
      const p = list.find((x) => x.icao24 === want);
      if (p) {
        globe.select(p.icao24);
        globe.onPick(p);
      }
    }
    first = false;
  } catch (err) {
    $("status").textContent = (err as Error).message || t.error;
  }
  if (!document.hidden) worldTimer = window.setTimeout(loadWorld, WORLD_MS);
}
$("refresh").onclick = () => loadWorld();
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) loadWorld();
});

// ---------- 押した1機：機種・経路・行き先の天気を引いて、経路の弧を描く ----------
globe.onPick = async (p) => {
  const card = $("world-card");
  if (!p) {
    card.hidden = true;
    return;
  }
  card.hidden = false;
  card.innerHTML = `<p class="muted">${t.loading}</p>`;
  try {
    const r = await fetch(`/api/plane?icao24=${p.icao24}`);
    const f = (await r.json()) as Flight & { error?: string };
    if (!r.ok) throw new Error(f.error);
    if (globe.pickedKey !== p.icao24) return;
    card.innerHTML = flightCard(f);
    card.querySelector<HTMLButtonElement>("[data-x]")!.onclick = (e) => explain(f.icao24, e.currentTarget as HTMLButtonElement);
    const a = f.route?.fromAirport,
      b = f.route?.toAirport;
    const ang = globe.showRoute(a ? { lat: a.lat, lon: a.lon, name: airportName(a, a.icao) } : null, b ? { lat: b.lat, lon: b.lon, name: airportName(b, b.icao) } : null, p);
    // 経路の全体が入るところまで寄る（短い経路ほど近く。縦長の画面では幅に合わせて引く）
    if (ang != null && a && b) {
      const [mla, mlo] = latLon(new THREE.Vector3().addVectors(xyz(a.lat, a.lon), xyz(b.lat, b.lon)).normalize());
      const narrow = Math.max(1, 1 / globe.camera.aspect);
      globe.flyTo(mla, mlo, 1 + Math.min(3, Math.max(0.35, ang * 2 * narrow)));
    } else globe.flyTo(p.lat, p.lon, 2.2);
  } catch (err) {
    card.innerHTML = `<p class="warn">${esc((err as Error).message || t.error)}</p>`;
  }
};

function flightCard(p: Flight): string {
  const airline = p.airline ? ((ja ? p.airline.ja : p.airline.en) ?? p.airline.en ?? p.airline.ja ?? p.airline.code) : null;
  const no = p.callsign.replace(/^[A-Z]{3}/, "");
  const head = p.callsign ? (airline ? t.flight(airline, no) : p.callsign) : t.unknownFlight;
  const ac = p.aircraft;
  const type = ac ? [maker(ac.manufacturer), ac.model ?? ac.typecode].filter(Boolean).join(" ") : "";
  const route = p.route
    ? `<div class="route"><span>${esc(airportName(p.route.fromAirport, p.route.from))}<small>${esc(p.route.fromAirport?.iata ?? p.route.from)}</small></span><i>→</i><span>${esc(airportName(p.route.toAirport, p.route.to))}<small>${esc(p.route.toAirport?.iata ?? p.route.to)}</small></span></div>`
    : `<div class="route none">${t.noRoute}</div>`;
  const pos = [
    p.altM != null ? t.alt(fmt(Math.round(p.altM / 10) * 10)) : "",
    p.speedKmh != null ? t.speed(fmt(Math.round(p.speedKmh))) : "",
    p.vrate != null && p.vrate > 1 ? t.climbing : p.vrate != null && p.vrate < -1 ? t.descending : "",
  ].filter(Boolean);
  const w = p.weather;
  const weather =
    w && p.route
      ? `<div class="wx"><b>${esc(t.weatherAt(airportName(p.route.toAirport, p.route.to)))}</b> ${esc(weatherWord(w, lang))}${w.tempC != null ? ` ${w.tempC}℃` : ""} <small>${esc(t.observed(new Intl.DateTimeFormat(ja ? "ja-JP" : "en-GB", { hour: "2-digit", minute: "2-digit" }).format(new Date(w.time))))}</small></div>`
      : "";
  return `<div class="c-head"><b>${esc(head)}</b>${ac?.registration ? `<small>${esc(ac.registration)}</small>` : ""}</div>
  ${route}
  ${type ? `<div class="type">${esc(type)}</div>` : ""}
  <div class="pos">${pos.map((s) => `<span>${esc(s)}</span>`).join("")}</div>
  ${weather}
  <div class="ai"><button class="ghost" data-x="1">${t.explain}</button><div class="ai-out"></div></div>`;
}

async function explain(icao24: string, btn: HTMLButtonElement) {
  const out = btn.nextElementSibling as HTMLElement;
  btn.disabled = true;
  out.innerHTML = `<p class="muted">${t.explaining}</p>`;
  try {
    const r = await fetch("/api/explain", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ icao24, lang }) });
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

loadWorld();
