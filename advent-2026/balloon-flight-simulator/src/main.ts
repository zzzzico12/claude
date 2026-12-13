import "./style.css";
import "leaflet/dist/leaflet.css";
import L from "leaflet";
import { mountAttribution } from "@advent/attribution";
import { PLACES } from "../lib/places.js";
import { aim, dirJa, distAz, simulate, WEATHER_BALLOON, type Aim, type Flight } from "../lib/sim.js";
import { sources } from "../lib/sources.js";
import { elevations, WindField } from "../lib/wind.js";
import { drawChart, type Chart } from "./chart.js";

const $ = (id: string) => document.getElementById(id) as HTMLElement;
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
mountAttribution($("attribution"), sources, { lang: "ja" });

// ---------- 地図 ----------
const map = L.map("map", { zoomControl: true, worldCopyJump: true }).setView([36.2, 138.5], 6);
L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
  maxZoom: 17,
  attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors ・ 風：<a href="https://open-meteo.com/">Weather data by Open-Meteo.com</a>（<a href="https://open-meteo.com/en/licence">CC BY 4.0</a>）',
}).addTo(map);

// 高さの色（低い＝淡い青 → 高い＝濃い青。5 km ごと）
const BANDS = ["#a9d1ec", "#79b2dd", "#4f92cb", "#2f72b3", "#1d5494", "#0f3770"];
const bandColor = (alt: number) => BANDS[Math.max(0, Math.min(BANDS.length - 1, Math.floor(alt / 5000)))];
const legend = new L.Control({ position: "bottomleft" });
legend.onAdd = () => {
  const d = L.DomUtil.create("div", "legend");
  // 地図を隠さないように横1行：高さ 0 [6色] 30 km ・ 点線＝落下中
  d.innerHTML = `<span>高さ 0</span><span class="ramp">${BANDS.map((c) => `<i style="background:${c}"></i>`).join("")}</span><span>30 km</span><span class="sep"><i class="dash"></i>落下中</span>`;
  return d;
};

const icon = (cls: string, svg: string, size = 28) => L.divIcon({ className: `mk ${cls}`, html: svg, iconSize: [size, size], iconAnchor: [size / 2, size / 2] });
const BALLOON_SVG = `<svg viewBox="0 0 24 32"><ellipse cx="12" cy="10" rx="8" ry="9.5" fill="#e5383b" stroke="#fff" stroke-width="1.5"/><ellipse cx="9" cy="6.5" rx="2" ry="3.5" fill="#fff" opacity=".55"/><path d="M12 19.5 L10.5 22 L13.5 22 Z" fill="#e5383b"/><path d="M12 22 Q10 26 12 31" stroke="#333" fill="none" stroke-width="1.3"/></svg>`;
const CHUTE_SVG = `<svg viewBox="0 0 24 28"><path d="M2 11 Q12 -3 22 11 Z" fill="#e3a008" stroke="#fff" stroke-width="1.2"/><path d="M3 11 L12 22 M21 11 L12 22 M12 11 L12 22" stroke="#333" stroke-width="1"/><rect x="9.5" y="21" width="5" height="5" rx="1" fill="#333"/></svg>`;
const START_SVG = `<svg viewBox="0 0 20 20"><circle cx="10" cy="10" r="7" fill="#fff" stroke="#2d7d5a" stroke-width="3"/></svg>`;
const BURST_SVG = `<svg viewBox="0 0 24 24"><path d="M12 1 L14.5 8.5 L22 7 L16.5 12.5 L21 19 L13.5 16.5 L12 23 L10.5 16.5 L3 19 L7.5 12.5 L2 7 L9.5 8.5 Z" fill="#e3a008" stroke="#fff" stroke-width="1.3"/></svg>`;
const TARGET_SVG = `<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="10" fill="#fff" stroke="#b3541e" stroke-width="2.5"/><circle cx="12" cy="12" r="5.5" fill="none" stroke="#b3541e" stroke-width="2.5"/><circle cx="12" cy="12" r="1.8" fill="#b3541e"/></svg>`;
const LAND_SVG = `<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9" fill="#fff" stroke="#b3541e" stroke-width="3"/><path d="M7.5 7.5 L16.5 16.5 M16.5 7.5 L7.5 16.5" stroke="#b3541e" stroke-width="3"/></svg>`;

// 結果のカードの絵（線の絵。色は文字色＝赤）
const ICONS: Record<string, string> = {
  start: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/></svg>`,
  target: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1.2" fill="currentColor"/></svg>`,
  land: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 11a9 7 0 0 1 18 0z"/><path d="M4 11l8 8 8-8M12 11v8"/></svg>`,
  clock: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>`,
  burst: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M12 2l2.4 6.6L21 7l-4.6 5.2L20 19l-6.5-2.6L12 22l-1.5-5.6L4 19l3.6-6.8L3 7l6.6 1.6z"/></svg>`,
  wind: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M3 8h11a3 3 0 1 0-3-3M3 12h16a3 3 0 1 1-3 3M3 16h8"/></svg>`,
};

// 使い方：from＝選んだ場所から放す、to＝選んだ場所に落としたい（放す場所を探す）
let mode: "from" | "to" = "from";
/** 地図で選んだ場所（from なら放す場所、to なら落としたい場所） */
let pick: { lat: number; lon: number; name: string } | null = null;
let pickMarker: L.Marker | null = null;
let aimed: Aim | null = null;
const layer = L.layerGroup().addTo(map);
let flight: Flight | null = null;
let chart: Chart | null = null;
let balloon: L.Marker | null = null;
let anim = 0;

$("presets").innerHTML =
  `<button type="button" data-gps><svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="5" fill="none" stroke="currentColor" stroke-width="1.6"/><circle cx="8" cy="8" r="2" fill="currentColor"/></svg> 現在地</button>` +
  PLACES.map((p, i) => `<button type="button" data-i="${i}">${esc(p.name)}</button>`).join("");
$("presets").addEventListener("click", (e) => {
  const b = (e.target as HTMLElement).closest<HTMLButtonElement>("button");
  if (!b) return;
  if (b.dataset.gps != null)
    return navigator.geolocation?.getCurrentPosition(
      (pos) => setPick(pos.coords.latitude, pos.coords.longitude, "現在地", true),
      () => ($("place-note").innerHTML = `<span class="warn">現在地を使えませんでした。地図を押して選んでください</span>`),
    );
  const p = PLACES[Number(b.dataset.i)];
  setPick(p.lat, p.lon, p.name, true);
});
map.on("click", (e: L.LeafletMouseEvent) => setPick(e.latlng.lat, e.latlng.wrap().lng, "地図で選んだ場所", false));

function setPick(lat: number, lon: number, name: string, pan: boolean) {
  if (Math.abs(lat) > 80) return;
  pick = { lat, lon, name };
  pickMarker?.remove();
  pickMarker = mode === "from" ? L.marker([lat, lon], { icon: icon("start", START_SVG, 20) }).addTo(map) : L.marker([lat, lon], { icon: icon("target", TARGET_SVG, 26), zIndexOffset: 500 }).addTo(map);
  if (pan) map.setView([lat, lon], Math.max(map.getZoom(), 7));
  $("place-note").innerHTML = `${mode === "from" ? "放す場所" : "落としたい場所"}：<b>${esc(name)}</b>（北緯 ${lat.toFixed(3)}°・東経 ${lon.toFixed(3)}°）`;
  ($("go") as HTMLButtonElement).disabled = false;
  const u = new URL(location.href);
  u.searchParams.set("lat", lat.toFixed(4));
  u.searchParams.set("lon", lon.toFixed(4));
  if (mode === "to") u.searchParams.set("mode", "to");
  else u.searchParams.delete("mode");
  history.replaceState(null, "", u);
}

function setMode(m: "from" | "to") {
  mode = m;
  document.querySelectorAll<HTMLButtonElement>(".modes button").forEach((b) => {
    b.classList.toggle("on", b.dataset.mode === m);
    b.setAttribute("aria-selected", String(b.dataset.mode === m));
  });
  $("go-label").textContent = m === "from" ? "風船を放す" : "放す場所を探す";
  cancelAnimationFrame(anim);
  layer.clearLayers();
  $("result").hidden = true;
  $("play").hidden = true;
  flight = null;
  aimed = null;
  if (pick) setPick(pick.lat, pick.lon, pick.name, false);
  else $("place-note").textContent = m === "from" ? "地図を押すと、そこから放します。" : "地図を押して、落としたい場所を選んでください。";
}
document.querySelector(".modes")!.addEventListener("click", (e) => {
  const b = (e.target as HTMLElement).closest<HTMLButtonElement>("button[data-mode]");
  if (b && b.dataset.mode !== mode) setMode(b.dataset.mode as "from" | "to");
});

// ---------- 放す ----------
$("go").addEventListener("click", () => void launch());
$("replay").addEventListener("click", () => flight && play(flight));

async function launch() {
  if (!pick) return;
  const go = $("go") as HTMLButtonElement;
  go.disabled = true;
  cancelAnimationFrame(anim);
  layer.clearLayers();
  $("result").hidden = true;
  $("play").hidden = true;
  $("explain-out").innerHTML = "";
  aimed = null;
  const status = $("status");
  const msg = mode === "from" ? "上空の風の予報を読み込んで、計算しています…" : "落ちる時刻から時間を巻き戻して、放す場所を探しています…";
  status.textContent = msg;
  try {
    // 放す時刻は「今」（10 分にそろえる。AI の解説がサーバーで同じ計算をし直すため）
    const t = Math.floor(Date.now() / 600_000) * 600_000;
    const field = new WindField({ kind: "forecast" });
    const t0 = performance.now();
    const onProgress = (p: number) => (status.textContent = `${msg} ${Math.round(p * 100)}%`);
    let f: Flight;
    if (mode === "from") {
      const [g] = await elevations([pick.lat], [pick.lon]);
      f = await simulate(field, { lat: pick.lat, lon: pick.lon, alt: g, t }, WEATHER_BALLOON, { ground: elevations, onProgress });
    } else {
      aimed = await aim(field, pick, t, WEATHER_BALLOON, { ground: elevations, onProgress });
      f = aimed.flight;
    }
    flight = f;
    status.textContent = `計算しました（${((performance.now() - t0) / 1000).toFixed(1)} 秒、風の予報の読み込み ${field.requests} 回${aimed ? `、飛ばし直し ${aimed.tries} 回` : ""}）。`;
    drawFlight(f);
    showResult(f);
    play(f);
  } catch (e) {
    status.innerHTML = `<span class="warn">${esc(e instanceof Error ? e.message : String(e))}</span>`;
  } finally {
    go.disabled = false;
  }
}

function drawFlight(f: Flight) {
  // 高さの帯が変わるところで線を分ける
  let seg: L.LatLngExpression[] = [];
  let cur = "";
  let up = true;
  const flush = () => {
    if (seg.length > 1) L.polyline(seg, { color: cur, weight: 4, opacity: 0.95, dashArray: up ? undefined : "6 6", interactive: false }).addTo(layer);
  };
  for (const p of f.pts) {
    const c = bandColor(p.alt);
    if (c !== cur || p.up !== up) {
      flush();
      seg = seg.length ? [seg[seg.length - 1]] : [];
      cur = c;
      up = p.up;
    }
    seg.push([p.lat, p.lon]);
  }
  flush();
  const min = (t: number) => Math.round((t - f.launch.t) / 60_000);
  L.marker([f.burst.lat, f.burst.lon], { icon: icon("burst", BURST_SVG, 26) })
    .bindTooltip(`割れたところ：${min(f.burst.t)} 分後・高さ ${Math.round(f.burst.alt).toLocaleString()} m`)
    .addTo(layer);
  L.marker([f.landing.lat, f.landing.lon], { icon: icon("land", LAND_SVG, 24) })
    .bindTooltip(`落ちたところ：${min(f.landing.t)} 分後`)
    .addTo(layer);
  if (mode === "to")
    L.marker([f.launch.lat, f.launch.lon], { icon: icon("start", START_SVG, 20) })
      .bindTooltip(`ここから放す：北緯 ${f.launch.lat.toFixed(3)}°・東経 ${f.launch.lon.toFixed(3)}°・地面の高さ ${Math.round(f.launch.alt).toLocaleString()} m`, { permanent: true, direction: "top", offset: [0, -10] })
      .addTo(layer);
  balloon = L.marker([f.launch.lat, f.launch.lon], { icon: icon("balloon", BALLOON_SVG, 30), interactive: false, zIndexOffset: 1000 }).addTo(layer);
  legend.addTo(map);
  map.fitBounds(L.latLngBounds(f.pts.map((p) => [p.lat, p.lon] as [number, number])).pad(0.15));
}

function showResult(f: Flight) {
  const land = distAz(f.launch.lat, f.launch.lon, f.landing.lat, f.landing.lon);
  const burst = distAz(f.launch.lat, f.launch.lon, f.burst.lat, f.burst.lon);
  const mins = Math.round((f.landing.t - f.launch.t) / 60_000);
  const hm = (m: number) => (m >= 60 ? `${Math.floor(m / 60)} 時間 ${m % 60} 分` : `${m} 分`);
  const jst = (t: number) => new Date(t + 9 * 3600_000).toISOString().slice(11, 16);
  const tile = (ic: string, label: string, value: string, sub: string) =>
    `<div class="tile"><div class="ti" aria-hidden="true">${ICONS[ic]}</div><div class="tl">${label}</div><div class="tv">${value}</div><div class="ts muted small">${sub}</div></div>`;
  const aimTiles = aimed && pick
    ? (() => {
        const d = distAz(pick.lat, pick.lon, f.launch.lat, f.launch.lon);
        return [
          tile("start", "放す場所", `${Math.round(d.dist / 1000)} km ${dirJa(d.az)}`, `落としたい場所から見て。北緯 ${f.launch.lat.toFixed(3)}°・東経 ${f.launch.lon.toFixed(3)}°、地面の高さ ${Math.round(f.launch.alt).toLocaleString()} m`),
          tile("target", "狙いとのずれ", aimed.miss < 1000 ? `${Math.round(aimed.miss)} m` : `${(aimed.miss / 1000).toFixed(1)} km`, `そこから飛ばし直して、落ちた場所と落としたい場所の差`),
        ];
      })()
    : [];
  $("tiles").innerHTML = [
    ...aimTiles,
    ...(aimed ? [] : [tile("land", "落ちる場所まで", `${Math.round(land.dist / 1000)} km`, `放した場所から${dirJa(land.az)}へ`)]),
    tile("clock", "飛んでいる時間", hm(mins), `${jst(f.launch.t)} に放して ${jst(f.landing.t)} に着地（日本時間）`),
    tile("burst", "割れる場所", `${Math.round(burst.dist / 1000)} km 先`, `${hm(Math.round((f.burst.t - f.launch.t) / 60_000))}後、高さ ${Math.round(f.burst.alt).toLocaleString()} m`),
    tile("wind", "いちばん強い風", `${Math.round(f.fastest.speed)} m/s`, `時速 ${Math.round(f.fastest.speed * 3.6)} km・高さ ${Math.round(f.fastest.alt).toLocaleString()} m`),
  ].join("");
  $("result").hidden = false;
  chart = drawChart($("chart"), f, (i) => {
    if (i == null) return;
    cancelAnimationFrame(anim);
    moveTo(f, i);
  });
}

function moveTo(f: Flight, i: number) {
  const p = f.pts[i];
  balloon?.setLatLng([p.lat, p.lon]);
  balloon?.setIcon(icon("balloon", p.up ? BALLOON_SVG : CHUTE_SVG, 30));
  chart?.setCursor(i);
  const m = Math.round((p.t - f.launch.t) / 60_000);
  $("clock").textContent = `放してから ${m} 分・高さ ${Math.round(p.alt).toLocaleString()} m・風 ${Math.round(p.speed)} m/s`;
}

/** 飛ぶ様子：全体を 20 秒で */
function play(f: Flight) {
  cancelAnimationFrame(anim);
  $("play").hidden = false;
  const n = f.pts.length;
  const t0 = performance.now();
  const step = (now: number) => {
    // requestAnimationFrame の時刻は、少し前（t0 より前）のことがある
    const k = Math.max(0, Math.min(1, (now - t0) / 20_000));
    moveTo(f, Math.round(k * (n - 1)));
    if (k < 1) anim = requestAnimationFrame(step);
  };
  anim = requestAnimationFrame(step);
}

// ---------- AI の解説 ----------
$("explain").addEventListener("click", async () => {
  if (!flight) return;
  const out = $("explain-out");
  const btn = $("explain") as HTMLButtonElement;
  btn.disabled = true;
  out.innerHTML = `<p class="muted small">通った場所の名前を調べて、AI が書いています（10〜20 秒）…</p>`;
  try {
    const res = await fetch("/api/explain", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ lat: flight.launch.lat, lon: flight.launch.lon, t: flight.launch.t }) });
    // サーバーが時間切れなどで JSON ではない返事（「An error occurred…」）を返しても、分かる言葉で出す
    const raw = await res.text();
    let j: { error?: string; text: string; unmatchedNumbers?: string[]; cached?: boolean };
    try {
      j = JSON.parse(raw);
    } catch {
      throw new Error(res.status === 504 || /timeout|timed out/i.test(raw) ? "解説を作るのに時間がかかりすぎました。少し待ってから、もう一度押してください" : `サーバーでエラーが起きました（${res.status}）。少し待ってから、もう一度押してください`);
    }
    if (!res.ok) throw new Error(j.error ?? `エラー ${res.status}`);
    const check = j.unmatchedNumbers?.length ? `<span class="warn">計算と照合できなかった数字：${j.unmatchedNumbers.map(esc).join("、")}</span>` : `<span class="ok">文章の数字は、すべて計算と一致しました</span>`;
    out.innerHTML = `<p class="ai-text">${esc(j.text)}</p><p class="muted small">${check}。AI（Claude）が、計算した軌跡と通った場所の名前（OpenStreetMap）だけから書いた文章です${j.cached ? "（同じ場所・時刻の解説を使い回しました）" : ""}。</p>`;
  } catch (e) {
    out.innerHTML = `<p class="warn">${esc(e instanceof Error ? e.message : String(e))}</p>`;
  } finally {
    btn.disabled = false;
  }
});

// ---------- URL で場所を渡せる（?lat=&lon=）。なければ東京駅 ----------
const q = new URLSearchParams(location.search);
if (q.get("mode") === "to") setMode("to");
const qlat = Number(q.get("lat")),
  qlon = Number(q.get("lon"));
if (q.get("lat") && Number.isFinite(qlat) && Number.isFinite(qlon)) setPick(qlat, qlon, "URL で指定した場所", true);
else setPick(PLACES[0].lat, PLACES[0].lon, PLACES[0].name, false);
