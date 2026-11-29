import "./style.css";
import { mountAttribution } from "@advent/attribution";
import * as THREE from "three";
import { compass } from "../lib/geo.js";
import type { Plane, TrailPoint } from "../lib/overhead.js";
import { sources, sourcesEn } from "../lib/sources.js";
import { weatherWord } from "../lib/weather-word.js";
import { SkyDome, toLocal, type PlaneObj } from "./dome.js";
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
  ["locate", t.locate],
  ["refresh", t.refresh],
  ["l-presets", t.presets],
  ["v-out", t.viewOutside],
  ["v-up", t.viewLookup],
  ["dome-note", t.domeNoteOutside],
  ["live", t.live],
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
  .forEach((b) => (b.onclick = () => goPlace(...PRESETS[b.dataset.k!], t.presetNames[b.dataset.k!])));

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
/** 10秒ごとに60回（10分）まで。OpenSky の1日の上限（4,000回）を使いすぎないように、そのあとは「続けて見る」を押してもらう */
const REFRESH_MS = 10_000;
const MAX_REFRESH = 60;

async function load(lat: number, lon: number, label: string) {
  where = { lat, lon, label };
  globe.setMe(lat, lon);
  refreshes = 0;
  for (const tr of tracks.values()) dome.removePlane(tr.obj);
  tracks.clear();
  picked = null;
  await refresh(true);
}

async function refresh(history = false) {
  if (!where) return;
  clearTimeout(timer);
  $("live").hidden = true;
  if (!planes.length) $("status").textContent = t.loading;
  try {
    const r = await fetch(`/api/overhead?lat=${where.lat}&lon=${where.lon}${history ? "&history=1" : ""}`);
    const j = await r.json();
    if (!r.ok) throw new Error(j.error);
    planes = j.planes;
    ingest(planes, j.trails ?? {});
    if (history) faceFirst();
    const at = new Intl.DateTimeFormat(ja ? "ja-JP" : "en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit" }).format(new Date(j.time * 1000));
    $("status").textContent = `${where.label}：${t.updated(at, planes.length)}`;
    render();
  } catch (err) {
    $("status").textContent = (err as Error).message || t.error;
  }
  if (mode === "dome" && refreshes++ < MAX_REFRESH && !document.hidden) {
    timer = window.setTimeout(() => refresh(), REFRESH_MS);
    $("live").hidden = false;
  } else $("refresh").textContent = t.resume;
}
$("refresh").onclick = () => {
  if (mode === "globe") return void loadWorld();
  refreshes = 0;
  $("refresh").textContent = t.refresh;
  refresh();
};
// 別のタブに移ったら止め、戻ったら続ける
document.addEventListener("visibilitychange", () => {
  if (document.hidden) return;
  if (mode === "dome" && where && refreshes <= MAX_REFRESH) refresh();
  if (mode === "globe") loadWorld();
});

$("locate").onclick = () => {
  $("status").textContent = t.locating;
  navigator.geolocation.getCurrentPosition(
    (p) => goPlace(p.coords.latitude, p.coords.longitude, t.here),
    () => ($("status").textContent = t.geoDenied),
    { enableHighAccuracy: false, timeout: 15_000, maximumAge: 60_000 },
  );
};

// ---------- 空のドーム（three.js）と、リアルタイムの軌跡 ----------
const dome = new SkyDome($("dome"));
dome.setMeLabel(t.here);
interface Track {
  obj: PlaneObj;
  /** 受け取った位置（時刻は UNIX 秒）。これを線でつないだものが軌跡 */
  points: { t: number; v: THREE.Vector3 }[];
  /** 速さ（km/秒）の向きつき */
  vel: THREE.Vector3;
  /** 画面に出している位置（受け取った位置から、速さと向きで今の位置を見積もり、なめらかに寄せる） */
  shown: THREE.Vector3 | null;
  /** 最新の一覧にいるか（いなくなったら薄くして消す） */
  gone: number | null;
}
const tracks = new Map<string, Track>();
let picked: string | null = null;

function ingest(list: Plane[], trails: Record<string, TrailPoint[]>) {
  const keys = new Set(list.map((p) => p.icao24));
  for (const p of list) {
    let tr = tracks.get(p.icao24);
    if (!tr) {
      tr = { obj: dome.addPlane(p.icao24, ""), points: [], vel: new THREE.Vector3(), shown: null, gone: null };
      tracks.set(p.icao24, tr);
      // 開いたときは、2分前までの位置から軌跡を始める
      for (const [tt, la, lo, alt] of trails[p.icao24] ?? []) tr.points.push({ t: tt, v: toLocal(where!.lat, where!.lon, la, lo, alt) });
    }
    tr.gone = null;
    const tt = p.seenAt ?? Date.now() / 1000;
    if (!tr.points.length || tt > tr.points[tr.points.length - 1].t) tr.points.push({ t: tt, v: toLocal(where!.lat, where!.lon, p.lat, p.lon, p.altM) });
    tr.points.sort((a, b) => a.t - b.t);
    if (tr.points.length > 120) tr.points.splice(0, tr.points.length - 120);
    // 速さ（km/h）と向き（北から時計回り）と上昇（m/s）を、東・上・北の速さ（km/秒）に
    const v = (p.speedKmh ?? 0) / 3600,
      a = ((p.track ?? 0) * Math.PI) / 180;
    tr.vel.set(Math.sin(a) * v, (p.vrate ?? 0) / 1000, -Math.cos(a) * v);
    tr.obj.label.element.textContent = `${p.callsign || "?"}${p.altM != null ? ` · ${fmt(Math.round(p.altM / 10) * 10)}m` : ""}`;
  }
  for (const [k, tr] of tracks) if (!keys.has(k) && tr.gone == null) tr.gone = performance.now();
}

dome.onFrame = (dt) => {
  const now = Date.now() / 1000;
  const firstKey = planes[0]?.icao24;
  for (const [k, tr] of tracks) {
    const last = tr.points[tr.points.length - 1];
    if (!last) continue;
    // 最後に受け取った位置から、40秒先までは速さと向きで進める（OpenSky の位置は数秒〜十数秒前のもの）
    const ahead = Math.min(40, Math.max(0, now - last.t));
    const want = last.v.clone().addScaledVector(tr.vel, ahead);
    want.y = Math.max(0, want.y);
    if (!tr.shown) tr.shown = want;
    else tr.shown.lerp(want, 1 - Math.exp(-dt * 3));
    // いなくなった機体は、15秒かけて薄くして消す
    const fade = tr.gone == null ? 1 : Math.max(0, 1 - (performance.now() - tr.gone) / 15_000);
    if (fade <= 0) {
      dome.removePlane(tr.obj);
      tracks.delete(k);
      continue;
    }
    dome.updatePlane(tr.obj, tr.shown, tr.points.map((p) => p.v), k === firstKey, k === picked, fade);
  }
};

/** 見上げる見方では、選んでいる（なければいちばん見えやすい）飛行機の方を向く。低い機体でも地平線が下に入るように、少し上を見る */
function faceFirst() {
  const p = planes.find((x) => x.icao24 === picked) ?? planes[0];
  if (p) dome.lookToward(p.bearing, Math.max(12, (p.elevation ?? 0) + 8));
}

function pick(key: string, scroll: boolean) {
  picked = picked === key ? null : key;
  document.querySelectorAll<HTMLElement>("[data-key]").forEach((c) => c.classList.toggle("picked", c.dataset.key === picked));
  faceFirst();
  if (scroll && picked) document.querySelector(`[data-key="${picked}"]`)?.scrollIntoView({ behavior: "smooth", block: "center" });
}
dome.onPick = (key) => pick(key, true);

for (const [id, v] of [
  ["v-out", "outside"],
  ["v-up", "lookup"],
] as const)
  $(id).onclick = () => {
    dome.setView(v);
    if (v === "lookup") faceFirst();
    $("v-out").setAttribute("aria-pressed", String(v === "outside"));
    $("v-up").setAttribute("aria-pressed", String(v === "lookup"));
    $("dome-note").textContent = v === "outside" ? t.domeNoteOutside : t.domeNoteLookup;
  };

// ---------- 地球儀（世界中の飛行機）と、ドームとの行き来 ----------
const globe = new Globe($("globe"));
fetch("/data/coast.json")
  .then((r) => r.json())
  .then((l) => globe.setCoast(l))
  .catch(() => {});
let mode: "globe" | "dome" = "globe";
let worldTimer: number | undefined;
/** 世界中の位置は全員で使い回して2分ごとに取り直すので、画面も2分ごとに聞く */
const WORLD_MS = 120_000;

async function loadWorld() {
  clearTimeout(worldTimer);
  if (mode !== "globe") return;
  try {
    const r = await fetch("/api/world");
    const j = await r.json();
    if (!r.ok) throw new Error(j.error);
    const list: GlobePlane[] = (j.planes as [string, string, number, number, number | null, number | null, number | null, number | null][]).map(([icao24, callsign, lat, lon, altM, track, speedKmh]) => ({ icao24, callsign, lat, lon, altM, track, speedKmh }));
    globe.setPlanes(list, j.time);
    worldPlanes = new Map(list.map((p) => [p.icao24, p]));
    // ?plane=<icao24>（共有用）：その飛行機を選んで、上空へ
    const want = new URLSearchParams(location.search).get("plane");
    if (want && !globe.pickedKey && worldPlanes.has(want)) {
      const p = worldPlanes.get(want)!;
      globe.select(p.icao24);
      globe.onPick(p);
      globe.flyTo(p.lat, p.lon, 2.6);
    }
    const at = new Intl.DateTimeFormat(ja ? "ja-JP" : "en-GB", { hour: "2-digit", minute: "2-digit" }).format(new Date(j.time * 1000));
    if (mode === "globe") $("status").textContent = t.worldStatus(fmt(list.length), at);
  } catch (err) {
    if (mode === "globe") $("status").textContent = (err as Error).message || t.error;
  }
  if (!document.hidden) worldTimer = window.setTimeout(loadWorld, WORLD_MS);
}
let worldPlanes = new Map<string, GlobePlane>();

function setMode(m: "globe" | "dome") {
  mode = m;
  $("sky").classList.toggle("mode-globe", m === "globe");
  $("sky").classList.toggle("mode-dome", m === "dome");
  globe.active = m === "globe";
  dome.active = m === "dome";
  $("planes").hidden = m !== "dome";
  $("world-card").hidden = m !== "globe" || !globe.pickedKey;
  $("dome-note").textContent = m === "globe" ? t.globeNote : dome.view === "outside" ? t.domeNoteOutside : t.domeNoteLookup;
  $("live").hidden = true;
  if (m === "globe") {
    clearTimeout(timer);
    loadWorld();
  } else clearTimeout(worldTimer);
  window.dispatchEvent(new Event("resize"));
}

/** 場所を選んだとき：地球儀ならその上空まで飛んでから、頭上のドームへ */
function goPlace(lat: number, lon: number, label: string) {
  if (mode === "globe") {
    globe.setMe(lat, lon);
    globe.flyTo(lat, lon, 1.08, () => goDome(lat, lon, label));
  } else load(lat, lon, label);
}
function goDome(lat: number, lon: number, label: string) {
  setMode("dome");
  dome.setView("outside");
  $("v-out").setAttribute("aria-pressed", "true");
  $("v-up").setAttribute("aria-pressed", "false");
  load(lat, lon, label);
}
globe.onZoomIn = (lat, lon) => goDome(Math.round(lat * 1000) / 1000, Math.round(lon * 1000) / 1000, t.mapPlace);
const toWorld = () => {
  setMode("globe");
  if (where) globe.reset(where.lat, where.lon);
};
dome.onZoomOut = toWorld;
$("to-world").onclick = toWorld;

// 地球儀で押した1機：機種・経路・行き先の天気を引いて、経路の弧を描く
globe.onPick = async (p) => {
  const card = $("world-card");
  if (!p) {
    card.hidden = true;
    return;
  }
  card.hidden = false;
  card.innerHTML = `<p class="muted">${t.loading}</p>`;
  try {
    const r = await fetch(`/api/plane?icao24=${p.icao24}&callsign=${encodeURIComponent(p.callsign)}&lat=${p.lat}&lon=${p.lon}`);
    const j = await r.json();
    if (!r.ok) throw new Error(j.error);
    if (globe.pickedKey !== p.icao24) return;
    const full = { ...j, lat: p.lat, lon: p.lon, altM: p.altM, track: p.track, speedKmh: p.speedKmh, vrate: null, groundKm: 0, bearing: 0, elevation: null, category: 0, seenAt: null } as Plane;
    card.innerHTML = worldCard(full);
    const f = j.route?.fromAirport,
      to = j.route?.toAirport;
    const ang = globe.showRoute(f ? { lat: f.lat, lon: f.lon, name: airportName(f, f.icao) } : null, to ? { lat: to.lat, lon: to.lon, name: airportName(to, to.icao) } : null, p);
    // 経路の全体が入るところまで寄る（短い経路ほど近く）
    if (ang != null && f && to) {
      const mid = new THREE.Vector3().addVectors(xyz(f.lat, f.lon), xyz(to.lat, to.lon)).normalize();
      const [mla, mlo] = latLon(mid);
      // 縦長の画面では横に入りきらないので、幅に合わせて引く
      const narrow = Math.max(1, 1 / globe.camera.aspect);
      globe.flyTo(mla, mlo, 1 + Math.min(3, Math.max(0.35, ang * 2 * narrow)));
    }
  } catch (err) {
    card.innerHTML = `<p class="warn">${esc((err as Error).message || t.error)}</p>`;
  }
};

function worldCard(p: Plane): string {
  const airline = p.airline ? ((ja ? p.airline.ja : p.airline.en) ?? p.airline.en ?? p.airline.ja ?? p.airline.code) : null;
  const no = p.callsign.replace(/^[A-Z]{3}/, "");
  const head = p.callsign ? (airline ? t.flight(airline, no) : p.callsign) : t.unknownFlight;
  const ac = p.aircraft;
  const type = ac ? [maker(ac.manufacturer), ac.model ?? ac.typecode].filter(Boolean).join(" ") : "";
  const route = p.route
    ? `<div class="route"><span>${esc(airportName(p.route.fromAirport, p.route.from))}<small>${esc(p.route.fromAirport?.iata ?? p.route.from)}</small></span><i>→</i><span>${esc(airportName(p.route.toAirport, p.route.to))}<small>${esc(p.route.toAirport?.iata ?? p.route.to)}</small></span></div>`
    : `<div class="route none">${t.noRoute}</div>`;
  const w = p.weather;
  return `<div class="c-head"><b>${esc(head)}</b>${ac?.registration ? `<small>${esc(ac.registration)}</small>` : ""}</div>${route}${type ? `<div class="type">${esc(type)}</div>` : ""}<div class="pos">${p.altM != null ? `<span>${esc(t.alt(fmt(Math.round(p.altM / 10) * 10)))}</span>` : ""}${p.speedKmh != null ? `<span>${esc(t.speed(fmt(Math.round(p.speedKmh))))}</span>` : ""}</div>${
    w && p.route ? `<div class="wx"><b>${esc(t.weatherAt(airportName(p.route.toAirport, p.route.to)))}</b> ${esc(weatherWord(w, lang))}${w.tempC != null ? ` ${w.tempC}℃` : ""}</div>` : ""
  }`;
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
  return `<li class="card ${i === 0 ? "first" : ""} ${p.icao24 === picked ? "picked" : ""}" data-card="${i}" data-key="${p.icao24}">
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
  $("planes").innerHTML = planes.length ? planes.map(card).join("") : `<li class="empty">${t.none}</li>`;
  $("planes")
    .querySelectorAll<HTMLButtonElement>("[data-x]")
    .forEach((b) => (b.onclick = () => explain(Number(b.dataset.x), b)));
  // カードを押すと、ドームの中のその飛行機を金色にする
  $("planes")
    .querySelectorAll<HTMLElement>("[data-key]")
    .forEach((c) =>
      c.addEventListener("click", (e) => {
        if ((e.target as HTMLElement).closest("button")) return;
        pick(c.dataset.key!, false);
        $("dome").scrollIntoView({ behavior: "smooth", block: "start" });
      }),
    );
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

// ?at=haneda で、その空港の近くから始める。?view=lookup で見上げる見方から（共有用）
const at = new URLSearchParams(location.search).get("at");
if (new URLSearchParams(location.search).get("view") === "lookup") $("v-up").click();
if (at && PRESETS[at]) {
  setMode("dome");
  load(...PRESETS[at], t.presetNames[at]);
} else setMode("globe");
