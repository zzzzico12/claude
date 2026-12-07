import "./style.css";
import "leaflet/dist/leaflet.css";
import L from "leaflet";
import exifr from "exifr";
import { mountAttribution } from "@advent/attribution";
import { hfovFrom35mm, match, placeLabels, type Fit, type PlacedLabel } from "../lib/match.js";
import { inside, panorama, pickLabels, visiblePeaks, type Dem, type Panorama, type Peak, type VisiblePeak } from "../lib/panorama.js";
import { PLACES } from "../lib/places.js";
import { extractSkyline, type Skyline } from "../lib/skyline.js";
import { sources } from "../lib/sources.js";
import { drawPanorama, drawPhoto } from "./draw.js";
import { initSeen } from "./seen.js";

const $ = (id: string) => document.getElementById(id) as HTMLElement;
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
mountAttribution($("attribution"), sources, { lang: "ja" });

// ---------- データ：標高（6秒角、int16）と山頂 ----------
async function loadDem(): Promise<Dem> {
  const meta = await (await fetch("/data/dem.json")).json();
  const res = await fetch("/data/dem.bin.gz");
  let buf = new Uint8Array(await res.arrayBuffer());
  // 配信のしかたによっては、すでに解凍されて届く（先頭が gzip の印 1f 8b のときだけ解凍）
  if (buf[0] === 0x1f && buf[1] === 0x8b) buf = new Uint8Array(await new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer());
  return { ...meta, h: new Int16Array(buf.buffer, buf.byteOffset, buf.byteLength / 2) };
}
const [dem, peaks] = await Promise.all([loadDem(), fetch("/data/peaks.json").then((r) => r.json() as Promise<Peak[]>)]);

// ---------- 状態 ----------
let place: { lat: number; lon: number; name: string } | null = null;
let photo: { bmp: ImageBitmap; sk: Skyline; hfov: number | null; name: string } | null = null;
let pano: Panorama | null = null;
let vis: VisiblePeak[] = [];
let fits: Fit[] = [];
let fitIndex = 0;

// ---------- 地図：撮った場所 ----------
const map = L.map("map", { zoomControl: true }).setView([35.5, 139.0], 8);
L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 17, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' }).addTo(map);
L.rectangle(
  [
    [dem.lat0, dem.lon0],
    [dem.lat1, dem.lon1],
  ],
  { color: "#356a8a", weight: 1, fill: false, dashArray: "4 4", interactive: false },
).addTo(map);
let marker: L.Marker | null = null;
map.on("click", (e: L.LeafletMouseEvent) => setPlace(e.latlng.lat, e.latlng.lng, "地図で選んだ場所"));

$("presets").innerHTML = PLACES.map((p, i) => `<button type="button" data-i="${i}">${esc(p.name)}</button>`).join("") + `<button type="button" data-gps><span aria-hidden="true">◎</span> 現在地</button>`;
$("presets").addEventListener("click", (e) => {
  const b = (e.target as HTMLElement).closest<HTMLButtonElement>("button");
  if (!b) return;
  if (b.dataset.gps != null)
    return navigator.geolocation?.getCurrentPosition(
      (pos) => setPlace(pos.coords.latitude, pos.coords.longitude, "現在地"),
      () => alert("現在地を使えませんでした"),
    );
  const p = PLACES[Number(b.dataset.i)];
  ($("eye") as HTMLInputElement).value = String(p.eye);
  setPlace(p.lat, p.lon, p.name);
});

function setPlace(lat: number, lon: number, name: string) {
  if (!inside(dem, lat, lon)) {
    $("place-note").innerHTML = `<span class="warn">その場所は標高データの範囲（点線の四角：北緯 ${dem.lat0}〜${dem.lat1}°・東経 ${dem.lon0}〜${dem.lon1}°）の外です。</span>`;
    return;
  }
  place = { lat, lon, name };
  marker?.remove();
  marker = L.marker([lat, lon]).addTo(map);
  map.setView([lat, lon], Math.max(map.getZoom(), 10));
  $("place-note").textContent = `${name}：北緯 ${lat.toFixed(4)}°・東経 ${lon.toFixed(4)}°`;
  const u = new URL(location.href);
  u.searchParams.set("lat", lat.toFixed(4));
  u.searchParams.set("lon", lon.toFixed(4));
  u.searchParams.set("eye", ($("eye") as HTMLInputElement).value);
  history.replaceState(null, "", u);
  fits = [];
  updateGo();
  // 場所が決まったら、山並みはすぐ描く（写真がなくても）
  computePanorama();
}

// ---------- 写真 ----------
$("file").addEventListener("change", (e) => {
  const input = e.target as HTMLInputElement;
  void useFile(input.files?.[0]);
  input.value = "";
});
const drop = $("drop");
drop.addEventListener("dragover", (e) => {
  e.preventDefault();
  drop.classList.add("over");
});
drop.addEventListener("dragleave", () => drop.classList.remove("over"));
drop.addEventListener("drop", (e) => {
  e.preventDefault();
  drop.classList.remove("over");
  void useFile(e.dataTransfer?.files[0]);
});

async function useFile(file: File | undefined) {
  if (!file || !file.type.startsWith("image/")) return;
  let bmp: ImageBitmap;
  try {
    bmp = await createImageBitmap(file);
  } catch {
    $("photo-note").textContent = "この画像は読めませんでした";
    return;
  }
  // 稜線は横 480 画素に縮めて取り出す
  const W = 480,
    H = Math.round((bmp.height / bmp.width) * W);
  const c = document.createElement("canvas");
  c.width = W;
  c.height = H;
  const g = c.getContext("2d", { willReadFrequently: true })!;
  g.drawImage(bmp, 0, 0, W, H);
  const sk = extractSkyline(g.getImageData(0, 0, W, H).data, W, H);
  // 写真の情報：撮った場所（GPS）と、焦点距離（35mm 判に直したもの）
  let hfov: number | null = null;
  const notes: string[] = [];
  try {
    const ex = await exifr.parse(file, { gps: true, pick: ["FocalLengthIn35mmFormat", "latitude", "longitude", "GPSLatitude", "GPSLongitude"] });
    if (ex?.FocalLengthIn35mmFormat) {
      hfov = hfovFrom35mm(ex.FocalLengthIn35mmFormat, bmp.height > bmp.width);
      notes.push(`焦点距離 ${ex.FocalLengthIn35mmFormat}mm（35mm 判）→ 横の画角 ${hfov.toFixed(0)}°`);
    }
    if (ex?.latitude != null && ex?.longitude != null) {
      if (inside(dem, ex.latitude, ex.longitude)) {
        notes.push("撮った場所は写真の位置情報から");
        setPlace(ex.latitude, ex.longitude, "写真の位置情報");
      } else notes.push("写真の位置情報は範囲の外でした。地図で選んでください");
    } else notes.push("写真に位置情報がありません。撮った場所を地図で選んでください");
  } catch {
    notes.push("写真の情報を読めませんでした。撮った場所を地図で選んでください");
  }
  photo = { bmp, sk, hfov, name: file.name };
  fits = [];
  $("drop").hidden = true;
  $("photo-wrap").hidden = false;
  $("photo-note").textContent = notes.join("。");
  drawPhoto($("photo") as HTMLCanvasElement, bmp, sk, null, null, []);
  $("result").innerHTML = "";
  updateGo();
}

function updateGo() {
  const b = $("go") as HTMLButtonElement;
  b.disabled = !(photo && place);
  $("go-note").textContent = !photo ? "写真を選ぶと押せます。写真がなくても、場所を選べば下に山並みが出ます。" : !place ? "撮った場所を地図で選ぶと押せます。" : "写真の山の形と、計算した山並みを照らし合わせます。";
}

// ---------- 山並み ----------
function computePanorama() {
  if (!place) return;
  const eye = Math.max(0, Math.min(700, Number(($("eye") as HTMLInputElement).value) || 2));
  const t0 = performance.now();
  pano = panorama(dem, place.lat, place.lon, { eye });
  vis = visiblePeaks(dem, pano, peaks);
  const ms = performance.now() - t0;
  $("pano-card").hidden = false;
  $("pano-note").textContent = `（目の高さ 海から ${Math.round(pano.eyeAlt).toLocaleString()} m。見える山頂 ${vis.length.toLocaleString()}。計算 ${Math.round(ms)}ms）`;
  $("explain-out").innerHTML = "";
  drawPano();
}
$("eye").addEventListener("change", () => {
  fits = [];
  computePanorama();
});

let panoHits: { x: number; y: number; w: number; h: number; peak: VisiblePeak }[] = [];
function drawPano() {
  if (!pano) return;
  const fit = fits[fitIndex];
  const labels = pickLabels(vis, 1.2, 60);
  const r = drawPanorama($("pano") as HTMLCanvasElement, pano, labels, fit ? { az: fit.az, hfov: fit.hfov } : null);
  panoHits = r.hits;
  // 写真の範囲（なければ、いちばん高い山）が見えるところまで横に動かす
  const focus = fit ? fit.az : (labels.sort((a, b) => b.ele - a.ele)[0]?.az ?? 0);
  const sc = $("pano-scroll");
  sc.scrollLeft = r.layout.x(focus) - sc.clientWidth / 2;
}
$("pano").addEventListener("click", (e) => {
  const cv = e.currentTarget as HTMLCanvasElement;
  const rect = cv.getBoundingClientRect();
  const x = e.clientX - rect.left,
    y = e.clientY - rect.top;
  const h = panoHits.find((h) => x >= h.x && x <= h.x + h.w && y >= h.y && y <= h.y + h.h);
  if (h) showPeak(h.peak);
});

const DIRS = ["北", "北北東", "北東", "東北東", "東", "東南東", "南東", "南南東", "南", "南南西", "南西", "西南西", "西", "西北西", "北西", "北北西"];
const dirJa = (az: number) => DIRS[Math.round(az / 22.5) % 16];
function showPeak(v: VisiblePeak) {
  $("peak-info").innerHTML = `<div class="peak"><b>${esc(v.name)}</b>${v.en ? ` <span class="muted">${esc(v.en)}</span>` : ""}
    <span>標高 ${v.ele.toLocaleString()} m・${dirJa(v.az)}（${v.az.toFixed(1)}°）へ ${(v.dist / 1000).toFixed(1)} km・見上げる角度 ${v.angle.toFixed(2)}°</span>
    <span class="links">${v.wd ? `<a href="https://www.wikidata.org/wiki/${esc(v.wd)}" target="_blank" rel="noopener">Wikidata</a> ` : ""}<a href="https://www.openstreetmap.org/node/${v.id}" target="_blank" rel="noopener">OpenStreetMap</a></span></div>`;
}

// ---------- 名前を付ける（照らし合わせ） ----------
$("go").addEventListener("click", () => {
  if (!photo || !place) return;
  if (!pano) computePanorama();
  const t0 = performance.now();
  fits = match(pano!, photo.sk, { hfov: photo.hfov });
  fitIndex = 0;
  const ms = performance.now() - t0;
  showFit(ms);
});

function showFit(ms?: number) {
  if (!photo || !pano) return;
  const fit = fits[fitIndex];
  if (!fit) {
    $("result").innerHTML = `<p class="warn">写真から山の形をうまく取り出せませんでした。空と山の境目がはっきりした写真で試してください。</p>`;
    return;
  }
  const labels: PlacedLabel[] = placeLabels(fit, photo.sk, vis, 12);
  drawPhoto($("photo") as HTMLCanvasElement, photo.bmp, photo.sk, fit, pano, labels);
  const good = fit.quality > 0.6 ? "よく合っています" : fit.quality > 0.35 ? "だいたい合っています" : "あまり合っていません（ほかの候補も見てください）";
  $("result").innerHTML = `<p class="fit"><b>${labels.length ? labels.map((l) => esc(l.name)).join("・") : "名前の付く山はありません"}</b></p>
    <p class="small">写真の真ん中は ${dirJa(fit.az)}（${fit.az.toFixed(1)}°）、横の画角 ${fit.hfov.toFixed(0)}°、上下の傾き ${fit.tilt.toFixed(1)}°。稜線のずれ ${fit.cost.toFixed(1)} 画素（横 480 画素で）、合い方 ${(fit.quality * 100).toFixed(0)}% → ${good}${ms != null ? `（${Math.round(ms)}ms）` : ""}</p>
    <p class="small muted">白い点線：写真から取り出した山の形　金色の線：標高データから計算した山並み</p>
    ${fits.length > 1 ? `<div class="alts">ほかの候補：${fits.map((f, i) => `<button type="button" data-i="${i}" class="${i === fitIndex ? "on" : ""}">${dirJa(f.az)} ${f.az.toFixed(0)}°（${(f.quality * 100).toFixed(0)}%）</button>`).join("")}</div>` : ""}`;
  drawPano();
}
$("result").addEventListener("click", (e) => {
  const b = (e.target as HTMLElement).closest<HTMLButtonElement>("button[data-i]");
  if (!b) return;
  fitIndex = Number(b.dataset.i);
  showFit();
});

// ---------- AI の解説 ----------
$("explain").addEventListener("click", async () => {
  if (!place) return;
  const btn = $("explain") as HTMLButtonElement;
  btn.disabled = true;
  $("explain-out").innerHTML = `<p class="muted">見えている山を調べています…</p>`;
  const fit = fits[fitIndex];
  try {
    const r = await fetch("/api/explain", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ lat: place.lat, lon: place.lon, eye: Number(($("eye") as HTMLInputElement).value) || 2, name: place.name, frame: fit ? { az: fit.az, hfov: fit.hfov } : null }),
    });
    const j = await r.json();
    if (!r.ok) throw new Error(j.error);
    $("explain-out").innerHTML =
      j.text
        .split(/\n+/)
        .filter(Boolean)
        .map((x: string) => `<p>${esc(x)}</p>`)
        .join("") +
      `<p class="small">${j.unmatchedNumbers.length ? `<span class="warn">⚠ 計算と照合できなかった数字：${esc(j.unmatchedNumbers.join(", "))}</span>` : `<span class="ok">✓ 文章の数字は、計算した数字と一致しました</span>`}${j.cached ? `<span class="muted">（前の解説を使い回しました）</span>` : ""}</p>`;
  } catch (err) {
    $("explain-out").innerHTML = `<p class="warn">${esc((err as Error).message || "解説を作れませんでした")}</p>`;
  } finally {
    btn.disabled = false;
  }
});

updateGo();
// URL：?lat=35.4167&lon=138.8746&eye=2（その場所から開く）
{
  const q = new URLSearchParams(location.search);
  const lat = Number(q.get("lat")),
    lon = Number(q.get("lon"));
  if (q.get("eye")) ($("eye") as HTMLInputElement).value = String(Number(q.get("eye")) || 2);
  if (q.get("lat") && Number.isFinite(lat) && Number.isFinite(lon)) setPlace(lat, lon, PLACES.find((p) => Math.abs(p.lat - lat) < 1e-3 && Math.abs(p.lon - lon) < 1e-3)?.name ?? "URL の場所");
}

// ---------- タブ：写真の山の名前を調べる／山が見える場所マップ ----------
const seen = initSeen(dem, peaks, (lat, lon, name) => {
  showTab("photo");
  setPlace(lat, lon, name);
  $("pano-card").scrollIntoView({ behavior: "smooth", block: "start" });
});
function showTab(t: "photo" | "seen", wd?: string | null) {
  document.querySelectorAll<HTMLButtonElement>(".tabs button").forEach((b) => {
    b.classList.toggle("on", b.dataset.tab === t);
    b.setAttribute("aria-selected", String(b.dataset.tab === t));
  });
  $("tab-photo").hidden = t !== "photo";
  $("tab-seen").hidden = t !== "seen";
  const u = new URL(location.href);
  if (t === "seen") {
    seen.show(wd);
    u.searchParams.set("tab", "seen");
  } else {
    u.searchParams.delete("tab");
    u.searchParams.delete("peak");
    setTimeout(() => map.invalidateSize(), 0);
  }
  history.replaceState(null, "", u);
}
document.querySelector(".tabs")!.addEventListener("click", (e) => {
  const b = (e.target as HTMLElement).closest<HTMLButtonElement>("button[data-tab]");
  if (b) showTab(b.dataset.tab as "photo" | "seen");
});
{
  const q = new URLSearchParams(location.search);
  if (q.get("tab") === "seen") showTab("seen", q.get("peak"));
}
