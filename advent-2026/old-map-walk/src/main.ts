import "leaflet/dist/leaflet.css";
import "./style.css";
import { mountAttribution } from "@advent/attribution";
import { WarpedMapLayer } from "@allmaps/leaflet";
import L from "leaflet";
import { sources } from "../lib/sources.js";
import { PhotoLayer } from "./photos.js";

const $ = (id: string) => document.getElementById(id)!;
mountAttribution($("attribution"), sources, { lang: "ja" });

interface Sheet {
  id: string;
  year: number;
  title: string;
  volume: string;
  publisher: string;
  item: string;
  /** [西, 南, 東, 北] */
  bbox: [number, number, number, number];
  map: unknown;
}

// マンハッタンの範囲と、外にいるときに出す場所（フラットアイアン・ビルのあたり）
const MANHATTAN = L.latLngBounds([40.68, -74.03], [40.89, -73.9]);
const START: [number, number] = [40.7411, -73.9897];
/** 古地図を出すズーム（地図帳の 1 枚は 300 m 四方ほどなので、これより引くと枚数が多すぎる） */
const MIN_ZOOM = 15;
const MAX_SHEETS = 40;

// ---------- 地図 ----------
const params = new URLSearchParams(location.hash.slice(1));
// 地図は「人の向く方向が上」に回す。Leaflet は回せないので、#map を対角線の大きさの正方形にして CSS で回す（src/style.css）。
// 回すとマウス・指の向きがずれるので、ドラッグ・押す・キーは Leaflet に任せず自前で行う（下の「歩く人」）
const map = L.map("map", {
  zoomControl: false,
  attributionControl: false,
  dragging: false,
  keyboard: false,
  doubleClickZoom: false,
  boxZoom: false,
  scrollWheelZoom: "center",
  touchZoom: "center",
  minZoom: 12,
  maxZoom: 19,
  maxBounds: MANHATTAN.pad(0.3),
}).setView(
  [Number(params.get("lat")) || START[0], Number(params.get("lon")) || START[1]],
  Number(params.get("z")) || 17,
);
L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
  maxZoom: 19,
  attribution:
    '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors ・ 古地図：<a href="https://www.nypl.org/">The New York Public Library</a>（パブリックドメイン）・位置合わせ：<a href="https://allmaps.org/">Allmaps</a>',
}).addTo(map);

// 昔の写真（Commons は画像を、OldNYC は印とリンク）。古地図より上
const photos = new PhotoLayer(map, document.getElementById("photo-card")!);
photos.load().catch(() => {});

// 古地図（Allmaps が IIIF の画像を WebGL でゆがめて重ねる）
const warped = new WarpedMapLayer(undefined, { zIndex: 10 });
warped.addTo(map);
// 引いているときは、古地図がある範囲だけを枠で出す
const cover = L.layerGroup().addTo(map);

let sheets: Sheet[] = [];
const byId = new Map<string, Sheet>();
let era = 0; // 年代（1900 なら 1900〜1909 年）
const shown = new Map<string, string>(); // 地図の id → Allmaps の mapId

const decade = (y: number) => Math.floor(y / 10) * 10;
const inView = (s: Sheet, b: L.LatLngBounds) => b.intersects(L.latLngBounds([s.bbox[1], s.bbox[0]], [s.bbox[3], s.bbox[2]]));
const contains = (s: Sheet, ll: L.LatLng) => ll.lng >= s.bbox[0] && ll.lng <= s.bbox[2] && ll.lat >= s.bbox[1] && ll.lat <= s.bbox[3];

/** 「今」の札（古地図を出さず、今の地図だけ） */
const NOW = 2026;
function eraSheets(): Sheet[] {
  if (era === NOW) return [];
  return sheets.filter((s) => decade(s.year) === era);
}

/** 画面に見えている範囲の地図だけを Allmaps に渡す（多すぎると画像の読み込みが重い） */
function refresh() {
  const b = map.getBounds().pad(0.15);
  const z = map.getZoom();
  const list = eraSheets().filter((s) => inView(s, b));
  cover.clearLayers();
  $("zoom-hint").hidden = z >= MIN_ZOOM || !list.length;
  let want: Sheet[] = [];
  if (z >= MIN_ZOOM) {
    // 同じ場所に何枚もあるときは新しい版を上に（年の順に足す）。真ん中に近いものから最大 MAX_SHEETS 枚
    const c = map.getCenter();
    want = list
      .map((s) => ({ s, d: c.distanceTo([(s.bbox[1] + s.bbox[3]) / 2, (s.bbox[0] + s.bbox[2]) / 2]) }))
      .sort((a, b) => a.d - b.d)
      .slice(0, MAX_SHEETS)
      .map((x) => x.s)
      .sort((a, b) => a.year - b.year);
  } else {
    for (const s of list.slice(0, 600))
      L.rectangle(
        [
          [s.bbox[1], s.bbox[0]],
          [s.bbox[3], s.bbox[2]],
        ],
        { weight: 0.6, color: "#8a5a2b", fillColor: "#c9a36b", fillOpacity: 0.25, interactive: false },
      ).addTo(cover);
  }
  const wantIds = new Set(want.map((s) => s.id));
  for (const [id, mapId] of shown)
    if (!wantIds.has(id)) {
      warped.removeGeoreferencedMapById(mapId);
      shown.delete(id);
    }
  for (const s of want) {
    if (shown.has(s.id)) continue;
    try {
      const mapId = warped.addGeoreferencedMap(s.map);
      if (mapId) shown.set(s.id, mapId);
    } catch (e) {
      console.warn("古地図を重ねられない", s.id, e);
    }
  }
  hideStale();
  photos.refresh();
  updateSheetInfo();
  history.replaceState(null, "", `#lat=${map.getCenter().lat.toFixed(5)}&lon=${map.getCenter().lng.toFixed(5)}&z=${z}&era=${era}`);
}

/** 真ん中の地図（いちばん新しい版）の名前と年 */
function centerSheet(): Sheet | undefined {
  const c = map.getCenter();
  return eraSheets()
    .filter((s) => contains(s, c))
    .sort((a, b) => b.year - a.year)[0];
}

function updateSheetInfo() {
  const s = centerSheet();
  const el = $("sheet");
  if (era === NOW) {
    el.innerHTML = "<b>今</b>・OpenStreetMap（古地図なし）";
    return;
  }
  if (!s) {
    el.innerHTML = eraSheets().length ? `ここには ${era} 年代の地図がありません。ほかの年代を選ぶか、枠のある場所へ動かしてください` : "&nbsp;";
    return;
  }
  el.innerHTML = `<b>${s.year} 年</b>・${esc(s.publisher || "地図帳")}「${esc(s.title)}」 <a href="${s.item}" target="_blank" rel="noopener">NYPL で見る</a>`;
}

// ---------- 年代 ----------
function renderEras() {
  const counts = new Map<number, number>();
  for (const s of sheets) counts.set(decade(s.year), (counts.get(decade(s.year)) ?? 0) + 1);
  const el = $("eras");
  el.innerHTML = "";
  for (const [d, n] of [...counts].sort((a, b) => a[0] - b[0])) {
    const b = document.createElement("button");
    b.type = "button";
    b.role = "tab";
    b.dataset.era = String(d);
    b.className = d === era ? "on" : "";
    b.setAttribute("aria-selected", String(d === era));
    const ago = 2026 - (d + 5);
    b.innerHTML = `<b>${d}<small>年代</small></b><span>約 ${Math.round(ago / 10) * 10} 年前・${n} 枚</span>`;
    b.onclick = () => setEra(d);
    el.append(b);
  }
  // 最後に「今」
  const now = document.createElement("button");
  now.type = "button";
  now.role = "tab";
  now.dataset.era = String(NOW);
  now.className = `now${era === NOW ? " on" : ""}`;
  now.setAttribute("aria-selected", String(era === NOW));
  now.innerHTML = `<b>今<small>${NOW}</small></b><span>OpenStreetMap</span>`;
  now.onclick = () => setEra(NOW);
  el.append(now);
  // 選んでいる年代の札が見えるように
  scrollEraIntoView();
}

/** 選んでいる年代の札が見えるように、札の列を横に送る（ページは動かさない） */
function scrollEraIntoView() {
  const el = $("eras");
  const on = el.querySelector<HTMLElement>("button.on");
  if (on) el.scrollTo({ left: on.offsetLeft - el.offsetLeft - (el.clientWidth - on.offsetWidth) / 2, behavior: "smooth" });
}

function setEra(d: number) {
  era = d;
  setHat();
  applyLens();
  for (const b of $("eras").querySelectorAll<HTMLButtonElement>("button")) {
    const on = Number(b.dataset.era) === d;
    b.classList.toggle("on", on);
    b.setAttribute("aria-selected", String(on));
  }
  scrollEraIntoView();
  refresh();
}

/** 最初の年代：今いる場所に地図がある年代のうち、100 年前（1926 年）に近いもの */
function pickEra(): number {
  const c = map.getCenter();
  const here = new Set(sheets.filter((s) => contains(s, c)).map((s) => decade(s.year)));
  const all = [...new Set(sheets.map((s) => decade(s.year)))];
  const pool = here.size ? [...here] : all;
  return pool.sort((a, b) => Math.abs(a + 5 - 1926) - Math.abs(b + 5 - 1926))[0];
}

// ---------- 虫めがね：人のまわりの丸い窓の中だけ、古地図を消して今の地図を見せる ----------
// 古地図の絵（Allmaps の canvas。地図の箱と同じ大きさで、真ん中が人の足もと）に、丸い穴の CSS マスクをかける。丸なので、地図が回ってもずれない
let lensOn = true;
const mapBox = document.querySelector<HTMLElement>(".map-box")!;
function lensRadius() {
  return Math.round(Math.min(mapBox.clientWidth, mapBox.clientHeight) * 0.2);
}
function applyLens() {
  const c = (warped as unknown as { canvas?: HTMLCanvasElement }).canvas;
  const r = lensRadius();
  const ring = $("lens-ring");
  ring.hidden = !lensOn || era === NOW;
  ring.style.setProperty("--r", `${r}px`);
  if (!c) return;
  const m = lensOn ? `radial-gradient(circle at 50% 50%, transparent ${r - 1}px, #000 ${r + 1}px)` : "none";
  c.style.maskImage = m;
  c.style.setProperty("-webkit-mask-image", m);
}
$("photos-btn").addEventListener("click", (e) => {
  const on = (e.currentTarget as HTMLElement).getAttribute("aria-pressed") !== "true";
  (e.currentTarget as HTMLElement).setAttribute("aria-pressed", String(on));
  photos.setOn(on);
});
$("lens-btn").addEventListener("click", (e) => {
  lensOn = !lensOn;
  (e.currentTarget as HTMLElement).setAttribute("aria-pressed", String(lensOn));
  applyLens();
});
new ResizeObserver(applyLens).observe(mapBox);

// ---------- 年代の早送り：人のいる場所に地図がある年代を、古い順に 2 秒ずつ ----------
let flipTimer = 0;
let flipping = false;
function stopFlip() {
  flipping = false;
  clearTimeout(flipTimer);
  $("flip").setAttribute("aria-pressed", "false");
  $("flip").querySelector("span")!.textContent = "この場所の年代を早送り";
  $("flip-year").classList.remove("show");
}
$("flip").addEventListener("click", () => {
  if (flipping) return stopFlip();
  const c = map.getCenter();
  const eras = [...new Set(sheets.filter((s) => contains(s, c)).map((s) => decade(s.year)))].sort((a, b) => a - b);
  // 最後は今の地図で終わる
  if (eras.length) eras.push(NOW);
  if (eras.length < 3) {
    showMsg(eras.length ? "ここには 1 つの年代の地図しかありません" : "ここには古地図がありません。枠のある場所へ歩いてください");
    return;
  }
  hideMsg();
  flipping = true;
  $("flip").setAttribute("aria-pressed", "true");
  $("flip").querySelector("span")!.textContent = "早送りを止める";
  let i = 0;
  const next = () => {
    if (!flipping) return;
    setEra(eras[i]);
    const s = centerSheet();
    const y = $("flip-year");
    y.innerHTML = `<b>${eras[i] === NOW ? `今 ${NOW}` : (s?.year ?? eras[i])}</b><span>${i + 1} / ${eras.length}</span>`;
    y.classList.remove("show");
    void y.offsetWidth; // 数字の出かたの動きを毎回やり直す
    y.classList.add("show");
    i++;
    if (i < eras.length) flipTimer = window.setTimeout(next, 2200);
    else flipTimer = window.setTimeout(stopFlip, 2600);
  };
  next();
});

// ---------- 今いる場所 ----------
let here: L.CircleMarker | null = null;
$("here").addEventListener("click", () => {
  if (!navigator.geolocation) return showMsg("この端末では位置が取れません");
  showMsg("位置を調べています…");
  navigator.geolocation.getCurrentPosition(
    (p) => {
      const ll = L.latLng(p.coords.latitude, p.coords.longitude);
      if (!MANHATTAN.contains(ll)) {
        showMsg("マンハッタンの外にいるようです。古地図があるのはマンハッタンだけなので、地図はそのままにしています");
        return;
      }
      hideMsg();
      here?.remove();
      here = L.circleMarker(ll, { radius: 8, color: "#fff", weight: 3, fillColor: "#2a6fdb", fillOpacity: 1 }).addTo(map);
      map.setView(ll, Math.max(map.getZoom(), 17));
    },
    () => showMsg("位置が取れませんでした（ブラウザで位置の利用を許可してください）"),
    { enableHighAccuracy: true, timeout: 10000 },
  );
});
function showMsg(t: string) {
  $("msg").textContent = t;
  $("msg").hidden = false;
}
const hideMsg = () => ($("msg").hidden = true);

// ---------- AI の語り ----------
interface StoryOut {
  year: number;
  headline: string;
  sentences: { text: string; source: number; quote: string; quoteOk: boolean | null }[];
  sources: { id: number; title: string; titleJa: string | null; url: string; dist: number; status: string; built: number | null; gone: number | null }[];
  unmatchedNumbers: string[];
  cached?: boolean;
  error?: string;
}
const STATUS: Record<string, [string, string]> = {
  "then-and-now": ["今もある", "now"],
  "then-only": ["今はない", "gone"],
  after: ["まだなかった", "after"],
  unknown: ["年は不明", "unknown"],
};
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

$("ask").addEventListener("click", async () => {
  if (era === NOW) {
    $("story").innerHTML = `<p class="warn">「今」では語れません。古地図の年代を選んでから聞いてください</p>`;
    return;
  }
  const c = map.getCenter();
  const s = centerSheet();
  const year = s?.year ?? era + 5;
  const out = $("story");
  const btn = $("ask") as HTMLButtonElement;
  btn.disabled = true;
  out.innerHTML = `<p class="muted loading">${year} 年ごろの記事を探して、語りを書いています…（20 秒ほど）</p>`;
  try {
    const r = await fetch("/api/story", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ lat: c.lat, lon: c.lng, year, map: s ? `${s.publisher} ${s.title}` : "" }),
    });
    const d = (await r.json()) as StoryOut;
    if (!r.ok) throw new Error(d.error ?? `エラー（${r.status}）`);
    renderStory(d);
  } catch (e) {
    out.innerHTML = `<p class="warn">${esc(e instanceof Error ? e.message : String(e))}</p>`;
  } finally {
    btn.disabled = false;
  }
});

function renderStory(d: StoryOut) {
  const num = new Map(d.sources.map((s, i) => [s.id, i + 1]));
  const used = new Set(d.sentences.map((s) => s.source).filter(Boolean));
  const name = (s: StoryOut["sources"][number]) => s.titleJa ?? s.title;
  const sentences = d.sentences
    .map((s) => {
      const n = num.get(s.source);
      const mark = s.quoteOk === false ? `<span class="ng" title="引用が記事の本文に見つかりませんでした">要確認</span>` : "";
      const q = s.quote && n ? `<details><summary><sup>[${n}]</sup>${mark}</summary><blockquote lang="en">${esc(s.quote)}</blockquote></details>` : "";
      return `<li><span>${esc(s.text)}</span>${q}</li>`;
    })
    .join("");
  const srcs = d.sources
    .filter((s) => used.has(s.id))
    .map((s) => {
      const [label, cls] = STATUS[s.status] ?? ["", ""];
      const yrs = [s.built != null ? `${s.built} 年〜` : "", s.gone != null ? `${s.gone} 年まで` : ""].filter(Boolean).join(" ");
      return `<li><span class="n">[${num.get(s.id)}]</span> <a href="${s.url}" target="_blank" rel="noopener">${esc(name(s))}</a> <span class="badge ${cls}">${label}</span><span class="muted small">${yrs ? ` ${yrs}・` : " "}真ん中から ${s.dist} m</span></li>`;
    })
    .join("");
  const warn = d.unmatchedNumbers.length
    ? `<p class="warn small">記事にない数字が語りに入っています（${d.unmatchedNumbers.map(esc).join("・")}）。うのみにしないでください</p>`
    : "";
  $("story").innerHTML = `
    <p class="year-tag">${d.year} 年ごろ</p>
    <h3>${esc(d.headline)}</h3>
    <ol class="sentences">${sentences}</ol>
    ${warn}
    <h4>もとにした記事（英語版 Wikipedia）</h4>
    <ul class="sources">${srcs}</ul>
    <p class="muted small">「今もある／今はない」は Wikidata の年からコードで決めたもの。[番号] を押すと、記事の英文の引用が出ます（記事の本文にそのままあるかをコードで確かめています）。</p>`;
}

// ---------- 古地図の上を歩く人（人の視点：向いている方向が上） ----------
// 人は地図の真ん中に立ったまま、下の地図を動かし・回す
const walker = $("walker");
const mapEl = $("map");
const box = mapEl.parentElement as HTMLElement;
const WALK_PX = 90; // 1 秒に進む画面の画素（ズームによらず同じ速さに見える）
const RUN_X = 3;
const TURN = 110; // 1 秒に向きを変える角度
const keys = new Set<string>();
const pad = { f: 0, t: 0 };
let running = false;
/** 向き（度。北が 0、時計回り） */
let heading = 0;
/** 押した場所へ歩く（回していない地図の画素で、真ん中からの残りの道のり） */
let target: L.Point | null = null;
let lastT = performance.now();
let lastFoot: L.LatLng | null = null;
let lastNear = 0;
let footLeft = false;
const feet = L.layerGroup().addTo(map);

/** 地図を回す・大きさを合わせる（#map は対角線の正方形で、箱の真ん中に置く） */
function layout() {
  const w = box.clientWidth,
    h = box.clientHeight,
    d = Math.ceil(Math.hypot(w, h));
  if (mapEl.style.width === `${d}px` && mapEl.style.left === `${(w - d) / 2}px`) return;
  // 大きさを変えても、地図の真ん中（人の足もと）は動かさない。pan: false のままだと左上が固定され、真ん中がずれる
  const c = map.getCenter();
  Object.assign(mapEl.style, { width: `${d}px`, height: `${d}px`, left: `${(w - d) / 2}px`, top: `${(h - d) / 2}px` });
  map.invalidateSize({ pan: false });
  map.setView(c, map.getZoom(), { animate: false });
}
new ResizeObserver(layout).observe(box);
layout();
function applyHeading() {
  mapEl.style.transform = `rotate(${-heading}deg)`;
  mapEl.style.setProperty("--hd", `${heading}deg`);
  ($("compass").firstElementChild as HTMLElement).style.transform = `rotate(${-heading}deg)`;
}
/** 画面の向き（箱の真ん中からの画素）→ 回していない地図の向き */
const screenToMap = (x: number, y: number) => {
  const r = (heading * Math.PI) / 180;
  return L.point(x * Math.cos(r) - y * Math.sin(r), x * Math.sin(r) + y * Math.cos(r));
};

const KEY: Record<string, "f" | "b" | "l" | "r"> = { arrowup: "f", w: "f", arrowdown: "b", s: "b", arrowleft: "l", a: "l", arrowright: "r", d: "r" };
addEventListener("keydown", (e) => {
  const k = e.key.toLowerCase();
  // 入力欄で打っているときは歩かない（ページ全体あての入力は e.target が Element ではない）
  if (e.target instanceof Element && e.target.closest("input[type=text], input[type=search], textarea, select")) return;
  if (k === "shift") running = true;
  if (KEY[k]) {
    keys.add(k);
    target = null;
    if (flipping) stopFlip();
    e.preventDefault();
  }
});
addEventListener("keyup", (e) => {
  const k = e.key.toLowerCase();
  if (k === "shift") running = ($("run") as HTMLElement).getAttribute("aria-pressed") === "true";
  keys.delete(k);
});
addEventListener("blur", () => keys.clear());

// 十字のボタン：上＝前へ、下＝後ろへ、左右＝向きを変える。押している間だけ
for (const b of $("walk-pad").querySelectorAll<HTMLButtonElement>("button[data-f], button[data-t]")) {
  const set = (on: boolean) => {
    if (b.dataset.f) pad.f = on ? Number(b.dataset.f) : 0;
    if (b.dataset.t) pad.t = on ? Number(b.dataset.t) : 0;
    b.classList.toggle("on", on);
    if (on) target = null;
  };
  b.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    b.setPointerCapture(e.pointerId);
    set(true);
  });
  for (const ev of ["pointerup", "pointercancel", "lostpointercapture"]) b.addEventListener(ev, () => set(false));
  b.addEventListener("contextmenu", (e) => e.preventDefault());
}
$("run").addEventListener("click", (e) => {
  const el = e.currentTarget as HTMLElement;
  running = el.getAttribute("aria-pressed") !== "true";
  el.setAttribute("aria-pressed", String(running));
});
// 方位：押すと北を向く
$("compass").addEventListener("click", () => {
  heading = 0;
  target = null;
  applyHeading();
});
$("zoom-in").addEventListener("click", () => map.zoomIn());
$("zoom-out").addEventListener("click", () => map.zoomOut());

// 地図のドラッグ（回した向きに合わせて動かす）と、押した場所へ歩く。指 2 本（拡大）は Leaflet に任せる
const ptrs = new Map<number, { x: number; y: number; sx: number; sy: number }>();
mapEl.addEventListener("pointerdown", (e) => {
  if ((e.target as Element).closest(".leaflet-control, .photo-pin, .leaflet-interactive")) return;
  ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY });
});
addEventListener("pointermove", (e) => {
  const p = ptrs.get(e.pointerId);
  if (!p || ptrs.size > 1) return;
  const d = screenToMap(e.clientX - p.x, e.clientY - p.y);
  p.x = e.clientX;
  p.y = e.clientY;
  if (Math.hypot(e.clientX - p.sx, e.clientY - p.sy) > 6) {
    target = null;
    map.panBy(d.multiplyBy(-1), { animate: false });
  }
});
const up = (e: PointerEvent) => {
  const p = ptrs.get(e.pointerId);
  ptrs.delete(e.pointerId);
  if (!p || Math.hypot(e.clientX - p.sx, e.clientY - p.sy) > 6) return;
  // 押した：そちらを向いてから歩く
  const r = box.getBoundingClientRect();
  target = screenToMap(e.clientX - (r.left + r.width / 2), e.clientY - (r.top + r.height / 2));
};
addEventListener("pointerup", up);
addEventListener("pointercancel", (e) => ptrs.delete(e.pointerId));

const angleDiff = (a: number, b: number) => ((b - a + 540) % 360) - 180;

function step(t: number) {
  const dt = Math.min(0.1, (t - lastT) / 1000);
  lastT = t;
  let f = pad.f,
    turn = pad.t;
  for (const k of keys) {
    if (KEY[k] === "f") f += 1;
    if (KEY[k] === "b") f -= 1;
    if (KEY[k] === "l") turn -= 1;
    if (KEY[k] === "r") turn += 1;
  }
  const speed = WALK_PX * (running ? RUN_X : 1) * dt;
  let move: L.Point | null = null;
  if (target) {
    // 押した場所の方へ向きを変え、だいたい向いたら歩く
    const want = (Math.atan2(target.x, -target.y) * 180) / Math.PI;
    const diff = angleDiff(heading, want);
    const d = Math.hypot(target.x, target.y);
    if (d > 2) heading += Math.sign(diff) * Math.min(Math.abs(diff), TURN * 2 * dt);
    if (Math.abs(diff) < 35 || d < 2) {
      move = d <= speed ? target : target.multiplyBy(speed / d);
      target = d <= speed ? null : target.subtract(move);
    }
  } else if (turn) heading += Math.sign(turn) * TURN * dt;
  if (!target && f) {
    const r = (heading * Math.PI) / 180;
    move = L.point(Math.sin(r), -Math.cos(r)).multiplyBy(Math.sign(f) * speed);
  }
  heading = ((heading % 360) + 360) % 360;
  applyHeading();
  const walking = !!move && (move.x !== 0 || move.y !== 0);
  walker.classList.toggle("walking", walking);
  walker.classList.toggle("running", walking && running);
  if (move && walking) {
    map.panBy(move, { animate: false });
    leaveFoot(move);
    if (t - lastNear > 500) {
      lastNear = t;
      photos.near(map.getCenter());
    }
  }
  requestAnimationFrame(step);
}
requestAnimationFrame(step);

/** 足あと：12 m ごとに左右交互に。最大 40 個（地図と一緒に回る） */
function leaveFoot(move: L.Point) {
  const here = map.getCenter();
  if (lastFoot && here.distanceTo(lastFoot) < 12 * Math.max(1, 2 ** (17 - map.getZoom()))) return;
  lastFoot = here;
  footLeft = !footLeft;
  const n = Math.hypot(move.x, move.y) || 1;
  const side = L.point((-move.y / n) * (footLeft ? -3 : 3), (move.x / n) * (footLeft ? -3 : 3));
  const at = map.containerPointToLatLng(map.getSize().divideBy(2).add(side));
  const deg = (Math.atan2(move.y, move.x) * 180) / Math.PI + 90;
  L.marker(at, {
    interactive: false,
    keyboard: false,
    icon: L.divIcon({ className: "", html: `<div class="foot" style="transform:rotate(${deg.toFixed(0)}deg)"></div>`, iconSize: [0, 0] }),
  }).addTo(feet);
  const all = feet.getLayers();
  if (all.length > 40) feet.removeLayer(all[0]);
}

/** 年代で帽子を変える（1860 年代まではシルクハット、1910 年代までは山高帽、そのあとは中折れ帽） */
function setHat() {
  walker.dataset.hat = era === NOW ? "none" : era < 1870 ? "top" : era < 1920 ? "bowler" : "fedora";
}

// ---------- 読み込み ----------
// 見えている古地図の入れかえは、歩いている間も 0.4 秒ごと（止まるのを待つと、歩き続ける間は一度も入れかわらない）
let refreshTimer = 0,
  lastRefresh = 0;
map.on("move", () => {
  hideStale();
  if (performance.now() - lastRefresh > 400) {
    lastRefresh = performance.now();
    refresh();
  }
});
map.on("moveend", () => {
  clearTimeout(refreshTimer);
  refreshTimer = window.setTimeout(() => {
    lastRefresh = performance.now();
    refresh();
  }, 250);
});

/** Allmaps は、見えている範囲に古地図が 1 枚もないと描き直しを飛ばすので、前の絵が画面に貼りついて残る。そのときは古地図の絵を隠す */
function hideStale() {
  const b = map.getBounds();
  const any = [...shown.keys()].some((id) => {
    const s = byId.get(id);
    return s ? inView(s, b) : false;
  });
  const c = (warped as unknown as { canvas?: HTMLCanvasElement }).canvas;
  if (c) c.style.visibility = any ? "" : "hidden";
}
(async () => {
  try {
    const r = await fetch("/data/maps.json");
    sheets = await r.json();
    for (const x of sheets) byId.set(x.id, x);
  } catch {
    showMsg("地図の一覧を読み込めませんでした");
    return;
  }
  const want = Number(params.get("era"));
  era = want === NOW || sheets.some((s) => decade(s.year) === want) ? want : pickEra();
  renderEras();
  setHat();
  refresh();
  applyLens();
})();
