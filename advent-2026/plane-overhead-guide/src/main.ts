import "./style.css";
import { mountAttribution } from "@advent/attribution";
import * as THREE from "three";
import type { Flight } from "../lib/flight.js";
import { sources, sourcesEn } from "../lib/sources.js";
import { TYPE_NAMES } from "../lib/types.js";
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
  ["l-ask", t.askTitle],
  ["ask-go", t.askButton],
  ["ask-limit", t.askLimit],
] as const)
  $(id).textContent = text;
$("lang").onclick = () => switchLang(ja ? "en" : "ja");
($("question") as HTMLInputElement).placeholder = t.askPlaceholder;
mountAttribution($("attribution"), ja ? sources : sourcesEn, { lang });
if ("serviceWorker" in navigator && location.hostname !== "localhost") navigator.serviceWorker.register("/sw.js").catch(() => {});

// メーカーの名前（adsb.lol の機種の名前は英語の大文字。"BOEING 737-800" など）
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
/** 機種の名前：頭がメーカーなら、日本語の画面ではメーカーを日本語に */
function typeName(desc: string): string {
  for (const m of Object.keys(MAKER_JA).sort((a, b) => b.length - a.length))
    if (desc.startsWith(m + " ")) return `${ja ? MAKER_JA[m] : titleCase(m)} ${desc.slice(m.length + 1)}`;
  return desc;
}
const airportName = (a: { ja?: string; name: string } | null, icao: string) => (a ? ((ja ? a.ja : undefined) ?? a.name) : icao);

// ---------- 地球儀（世界中の飛行機） ----------
const globe = new Globe($("globe"));
// ?view=緯度,経度,距離（共有用）：そこを見たところから始める（距離は地球の半径を 1。1.9 より近いと今の位置になる）
{
  const v = new URLSearchParams(location.search).get("view")?.split(",").map(Number);
  if (v && v.length === 3 && v.every(Number.isFinite)) globe.flyTo(v[0], v[1], Math.min(5, Math.max(1.08, v[2])));
}
fetch("/data/coast.json")
  .then((r) => r.json())
  .then((l) => globe.setCoast(l))
  .catch(() => {});

type Raw = [string, string, number, number, number | null, number | null, number | null, number | null, string | null, string | null];
interface Snapshot {
  time: number;
  planes: Raw[];
  routes: Record<string, [string, string]>;
  airports: Record<string, [number, number, string, string]>;
  trails?: Record<string, number[]>;
  center?: [number, number];
  radiusKm?: number;
}

/** 地球儀全体の位置（3時間ごとに集めたもの）と、拡大したところの今の位置（2分ごと） */
let worldSnap: Snapshot | null = null;
let liveSnap: Snapshot | null = null;
let liveMsg = "";
let first = true;
let currentPlanes: GlobePlane[] = [];
/** 地球儀全体は3時間ごとにしか変わらないので、画面は10分ごとに聞けば十分 */
const WORLD_MS = 600_000;
/** 拡大したところは2分ごと（サーバーで全員と使い回し） */
const LIVE_MS = 120_000;
/** カメラがこれより近いと「拡大した」とみなして、今の位置を取る（地球の半径が 1） */
const LIVE_DIST = 1.9;

const toPlanes = (j: Snapshot, live: boolean): GlobePlane[] =>
  j.planes.map(([icao24, callsign, lat, lon, altM, track, speedKmh]) => {
    const rt = j.routes[icao24];
    const d = rt ? j.airports[rt[1]] : undefined;
    return { icao24, callsign, lat, lon, altM, track, speedKmh, dest: d ? { lat: d[0], lon: d[1] } : undefined, trail: j.trails?.[icao24], live };
  });

const hm = (t: number) => new Intl.DateTimeFormat(ja ? "ja-JP" : "en-GB", { hour: "2-digit", minute: "2-digit" }).format(new Date(t * 1000));

/** 地球儀全体と、今の位置を合わせて描く（今の位置の円の中は、今の位置だけにする） */
function draw() {
  if (!worldSnap) return;
  const liveList = liveSnap ? toPlanes(liveSnap, true) : [];
  const liveHex = new Set(liveList.map((p) => p.icao24));
  const c = liveSnap?.center;
  const inside = (p: GlobePlane) => !!c && xyz(p.lat, p.lon).angleTo(xyz(c[0], c[1])) * 6371 <= (liveSnap!.radiusKm ?? 0);
  const rest = toPlanes(worldSnap, false).filter((p) => !liveHex.has(p.icao24) && !inside(p));
  const list = [...rest, ...liveList];
  globe.setPlanes(list, liveSnap?.time ?? worldSnap.time);
  globe.setLiveArea(c ?? null, liveSnap?.radiusKm);
  currentPlanes = list;
  $("live").hidden = !liveSnap;
  const routes = Object.keys(worldSnap.routes).length;
  $("status").textContent = [t.worldStatus(fmt(worldSnap.planes.length), fmt(routes), hm(worldSnap.time)), liveSnap ? t.liveStatus(fmt(liveList.length)) : liveMsg || t.zoomHint].join(" ／ ");
}

let worldTimer: number | undefined;
async function loadWorld() {
  clearTimeout(worldTimer);
  try {
    const r = await fetch("/api/world");
    const j = await r.json();
    if (!r.ok) throw new Error(j.error);
    worldSnap = j as Snapshot;
    draw();
    // ?q=質問（共有用）：開いたときに、その質問を聞く
    const q = new URLSearchParams(location.search).get("q");
    if (first && q) {
      ($("question") as HTMLInputElement).value = q;
      void askAll();
    }
    // ?plane=<icao24>（共有用）：その飛行機を選んで開く
    const want = new URLSearchParams(location.search).get("plane");
    if (first && want) {
      const p = currentPlanes.find((x) => x.icao24 === want);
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

// 拡大しているときだけ、見ているところの今の位置を取る（格子が変わったら・2分たったら取り直す）
let liveKey = "";
let liveAt = 0;
let liveBusy = false;
async function checkLive() {
  const v = globe.view();
  if (v.dist >= LIVE_DIST) {
    if (liveSnap) {
      liveSnap = null;
      liveKey = "";
      draw();
    }
    return;
  }
  // 格子は2°くらい（サーバーと同じ丸め方でなくてよい。動いたかどうかだけ見る）
  const key = `${Math.round(v.lat / 2)}:${Math.round(v.lon / 2)}`;
  if (liveBusy || (key === liveKey && Date.now() - liveAt < LIVE_MS)) return;
  liveBusy = true;
  try {
    const r = await fetch(`/api/live?lat=${v.lat.toFixed(2)}&lon=${v.lon.toFixed(2)}`);
    const j = await r.json();
    if (!r.ok) throw new Error(j.error);
    liveSnap = j as Snapshot;
    liveMsg = "";
  } catch (err) {
    liveSnap = null;
    liveMsg = t.liveError((err as Error).message || t.error);
  } finally {
    liveKey = key;
    liveAt = Date.now();
    liveBusy = false;
  }
  draw();
}
setInterval(() => {
  if (!document.hidden) void checkLive();
}, 1000);

$("refresh").onclick = () => {
  liveAt = 0;
  void loadWorld();
};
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
    globe.showPickedTrail(f.trail, { lat: f.lat, lon: f.lon });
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
  const type = ac ? (ac.desc ? typeName(ac.desc) : (TYPE_NAMES[ac.typecode]?.join(" ") ?? ac.typecode)) : "";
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
  ${p.live ? "" : `<p class="small muted">${esc(t.oldPos(hm(p.time)))}</p>`}`;
}

// ---------- AI に聞く（全部の飛行機から探す） ----------
interface AskAnswer {
  understood: string;
  count: number;
  icao24s: string[];
  examples: { icao24: string; callsign: string; fromName: string | null; toName: string | null; altM: number | null; speedKmh: number | null; estDepartedJst: string | null }[];
  text: string;
  unmatchedNumbers: string[];
}
$("examples").innerHTML = t.askExamples.map((x) => `<button type="button" class="chip">${esc(x)}</button>`).join("");
$("examples").addEventListener("click", (e) => {
  const b = (e.target as HTMLElement).closest("button");
  if (!b) return;
  ($("question") as HTMLInputElement).value = b.textContent ?? "";
  void askAll();
});
($("ask-form") as HTMLFormElement).onsubmit = (e) => {
  e.preventDefault();
  void askAll();
};

async function askAll() {
  const question = ($("question") as HTMLInputElement).value.trim();
  if (!question) return;
  const btn = $("ask-go") as HTMLButtonElement;
  btn.disabled = true;
  $("answer").innerHTML = `<p class="muted">${t.explaining}</p>`;
  try {
    // 拡大して今の位置を見ているときは、そのあたりは今の位置から探してもらう
    const near = liveSnap?.center ? { lat: liveSnap.center[0], lon: liveSnap.center[1] } : undefined;
    const r = await fetch("/api/ask", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ question, lang, near }) });
    const j = (await r.json()) as AskAnswer & { error?: string };
    if (!r.ok) throw new Error(j.error);
    globe.select(null);
    $("world-card").hidden = true;
    globe.highlight(j.icao24s);
    globe.fitHighlight();
    const list = j.examples
      .map(
        (e) =>
          `<li><button data-k="${e.icao24}"><b>${esc(e.callsign || "?")}</b> <span>${e.fromName ? `${esc(e.fromName)} → ${esc(e.toName ?? "?")}` : esc(t.noRoute)}</span>${e.estDepartedJst ? ` <small>${esc(t.estDep(e.estDepartedJst))}</small>` : ""}</button></li>`,
      )
      .join("");
    $("answer").innerHTML =
      `<p class="small muted">${esc(t.understood(j.understood))}</p>` +
      j.text
        .split(/\n+/)
        .map((x) => `<p>${esc(x)}</p>`)
        .join("") +
      `<p class="small">${j.unmatchedNumbers.length ? `<span class="warn">${esc(t.unmatched(j.unmatchedNumbers.join(", ")))}</span>` : `<span class="ok">${t.allMatched}</span>`}</p>` +
      (j.count ? `<p class="found">${esc(t.found(fmt(j.count)))} <button type="button" class="ghost small-btn2" id="clear">${t.clear}</button></p><ul class="matches">${list}</ul>` : "");
    $("answer")
      .querySelectorAll<HTMLButtonElement>("[data-k]")
      .forEach((b) => (b.onclick = () => pickByKey(b.dataset.k!)));
    const c = document.getElementById("clear");
    if (c)
      c.onclick = () => {
        globe.highlight(null);
        $("answer").querySelector(".matches")?.remove();
        c.remove();
      };
  } catch (err) {
    $("answer").innerHTML = `<p class="warn">${esc((err as Error).message || t.error)}</p>`;
  } finally {
    btn.disabled = false;
  }
}

/** 一覧から1機を選ぶ（地球儀で押したのと同じ） */
function pickByKey(key: string) {
  const p = currentPlanes.find((x) => x.icao24 === key);
  if (!p) return;
  globe.select(key);
  globe.onPick(p);
  $("sky").scrollIntoView({ behavior: "smooth", block: "start" });
}

loadWorld();
