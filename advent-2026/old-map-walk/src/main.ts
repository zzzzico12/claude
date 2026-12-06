import "leaflet/dist/leaflet.css";
import "./style.css";
import { mountAttribution } from "@advent/attribution";
import { WarpedMapLayer } from "@allmaps/leaflet";
import L from "leaflet";
import { sources } from "../lib/sources.js";
import type { NowBuilding, OldBuilding, SheetLike, ThreeView } from "./three.js";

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
const map = L.map("map", { zoomControl: true, minZoom: 12, maxZoom: 19, maxBounds: MANHATTAN.pad(0.3) }).setView(
  [Number(params.get("lat")) || START[0], Number(params.get("lon")) || START[1]],
  Number(params.get("z")) || 17,
);
L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
  maxZoom: 19,
  attribution:
    '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors ・ 古地図：<a href="https://www.nypl.org/">The New York Public Library</a>（パブリックドメイン）・位置合わせ：<a href="https://allmaps.org/">Allmaps</a>',
}).addTo(map);

// 古地図（Allmaps が IIIF の画像を WebGL でゆがめて重ねる）
const warped = new WarpedMapLayer(undefined, { zIndex: 10 });
warped.addTo(map);
// 引いているときは、古地図がある範囲だけを枠で出す
const cover = L.layerGroup().addTo(map);

let sheets: Sheet[] = [];
let era = 0; // 年代（1900 なら 1900〜1909 年）
const shown = new Map<string, string>(); // 地図の id → Allmaps の mapId

const decade = (y: number) => Math.floor(y / 10) * 10;
const inView = (s: Sheet, b: L.LatLngBounds) => b.intersects(L.latLngBounds([s.bbox[1], s.bbox[0]], [s.bbox[3], s.bbox[2]]));
const contains = (s: Sheet, ll: L.LatLng) => ll.lng >= s.bbox[0] && ll.lng <= s.bbox[2] && ll.lat >= s.bbox[1] && ll.lat <= s.bbox[3];

function eraSheets(): Sheet[] {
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
  if (!s) {
    el.innerHTML = eraSheets().length ? `ここには ${era} 年代の地図がありません。ほかの年代を選ぶか、枠のある場所へ動かしてください` : "&nbsp;";
    $("fade-old").textContent = "昔";
    return;
  }
  el.innerHTML = `<b>${s.year} 年</b>・${esc(s.publisher || "地図帳")}「${esc(s.title)}」 <a href="${s.item}" target="_blank" rel="noopener">NYPL で見る</a>`;
  $("fade-old").textContent = `${s.year}`;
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
  // 選んでいる年代の札が見えるように
  const on = el.querySelector<HTMLElement>("button.on");
  if (on) el.scrollLeft = on.offsetLeft - el.offsetLeft - (el.clientWidth - on.offsetWidth) / 2;
}

function setEra(d: number) {
  era = d;
  for (const b of $("eras").querySelectorAll<HTMLButtonElement>("button")) {
    const on = Number(b.dataset.era) === d;
    b.classList.toggle("on", on);
    b.setAttribute("aria-selected", String(on));
  }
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

// ---------- 今と昔のスライダー ----------
const fade = $("fade") as HTMLInputElement;
const applyFade = () => {
  warped.setOpacity(Number(fade.value) / 100);
  cover.eachLayer((l) => (l as L.Rectangle).setStyle({ fillOpacity: 0.25 * (Number(fade.value) / 100) }));
};
fade.addEventListener("input", applyFade);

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

// ---------- 立体で見る・古地図の上を歩く ----------
let view: ThreeView | null = null;
let oldAll: OldBuilding[] | null = null;
let year3d = 0;
const nowCells = new Map<string, Promise<void>>(); // 今の建物を取った升目
let nowFailed = false;
const to3d = $("to3d") as HTMLButtonElement;
const walkBtn = $("walk") as HTMLButtonElement;
to3d.addEventListener("click", async () => {
  const on = to3d.getAttribute("aria-pressed") !== "true";
  to3d.setAttribute("aria-pressed", String(on));
  $("three-box").hidden = !on;
  if (!on) {
    // 歩いた先を、平らな地図の真ん中にする
    if (view) map.setView([view.here().lat, view.here().lon], map.getZoom());
    view?.dispose();
    view = null;
    setWalk(false);
    return;
  }
  const { ThreeView } = await import("./three.js");
  view = new ThreeView($("three-box"));
  const c = map.getCenter();
  year3d = centerSheet()?.year ?? era + 5;
  view.setOrigin(c.lat, c.lng);
  view.onMove = (lat, lon) => void loadAround(lat, lon);
  nowCells.clear();
  nowFailed = false;
  renderLegend(year3d);
  await loadAround(c.lat, c.lng);
});

/** その場所のまわりの古地図・今の建物・昔の建物を足す（歩いて動くたびに呼ぶ） */
async function loadAround(lat: number, lon: number) {
  if (!view) return;
  const v = view;
  const here = L.latLng(lat, lon);
  const dist = (b: [number, number, number, number]) => here.distanceTo([(b[1] + b[3]) / 2, (b[0] + b[2]) / 2]);
  v.addGround(
    eraSheets()
      .filter((x) => dist(x.bbox) < 600)
      .sort((a, b) => dist(a.bbox) - dist(b.bbox))
      .slice(0, 20) as unknown as SheetLike[],
  );
  const msg = $("three-msg");
  const { fetchNowBuildings } = await import("./three.js");
  const GRID = 0.002; // api/buildings.ts と同じ升目
  const key = `${Math.round(lat / GRID)},${Math.round(lon / GRID)}`;
  if (!nowCells.has(key)) {
    msg.textContent = `${year3d} 年の地図・建物を読み込み中…`;
    nowCells.set(
      key,
      fetchNowBuildings(lat, lon)
        .then((b: NowBuilding[]) => {
          if (view === v) v.addNow(b, year3d);
          nowFailed = false;
        })
        .catch(() => {
          nowCells.delete(key); // あとでもう一度
          nowFailed = true;
        }),
    );
  }
  const [old] = await Promise.all([loadOld(), nowCells.get(key)]);
  if (view !== v) return;
  // 昔の建物は、地図の年代に近い年（±15 年）の形だけ
  v.addOld(old.filter((b) => Math.abs(b.year - year3d) <= 15 && here.distanceTo([b.ring[0][1], b.ring[0][0]]) < 500));
  msg.textContent = nowFailed
    ? "今の建物を読み込めませんでした（NYC のデータが一時的に使えません）。古地図と昔の建物だけ出しています"
    : `${year3d} 年の古地図の上${oldAll?.some((b) => Math.abs(b.year - year3d) <= 15 && here.distanceTo([b.ring[0][1], b.ring[0][0]]) < 500) ? "・昔の建物あり" : ""}`;
}

for (const [id, which] of [
  ["show-now", "now"],
  ["show-old", "old"],
] as const)
  $(id).addEventListener("change", (e) => view?.show(which, (e.target as HTMLInputElement).checked));

// 歩く
function setWalk(on: boolean) {
  walkBtn.setAttribute("aria-pressed", String(on));
  walkBtn.textContent = on ? "上から見る" : "歩く";
  $("walk-pad").hidden = !on;
  $("three-box").classList.toggle("walking", on);
  view?.setWalking(on);
  renderLegend(year3d);
}
walkBtn.addEventListener("click", () => setWalk(walkBtn.getAttribute("aria-pressed") !== "true"));
// 画面のボタン：押している間だけ進む・向きを変える
for (const b of $("walk-pad").querySelectorAll<HTMLButtonElement>("button[data-f], button[data-t]")) {
  const set = (v: number) => {
    if (!view) return;
    if (b.dataset.f) view.pad.f = v * Number(b.dataset.f);
    if (b.dataset.t) view.pad.t = v * Number(b.dataset.t);
  };
  b.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    b.setPointerCapture(e.pointerId);
    set(1);
  });
  for (const ev of ["pointerup", "pointercancel", "lostpointercapture"]) b.addEventListener(ev, () => set(0));
  b.addEventListener("contextmenu", (e) => e.preventDefault());
}
$("run").addEventListener("click", (e) => {
  const on = (e.currentTarget as HTMLElement).getAttribute("aria-pressed") !== "true";
  (e.currentTarget as HTMLElement).setAttribute("aria-pressed", String(on));
  if (view) view.padSpeed = on ? 5 : 1;
});

async function loadOld(): Promise<OldBuilding[]> {
  if (oldAll) return oldAll;
  const r = await fetch("/data/old-buildings.json");
  oldAll = r.ok ? ((await r.json()) as OldBuilding[]) : [];
  return oldAll;
}

function renderLegend(year: number) {
  const walking = walkBtn.getAttribute("aria-pressed") === "true";
  $("three-legend").innerHTML = `
    <div><i style="background:#b5573a"></i>今もある建物のうち ${year} 年より前に建ったもの</div>
    <div><i style="background:#fff;opacity:.6"></i>今の建物（${year} 年よりあと）</div>
    <div><i style="background:#d98b7a"></i><i style="background:#e8c66a"></i>昔の建物（一部の街だけ。高さは地図帳の階数 × 3.6 m）</div>
    <div class="muted">${
      walking
        ? matchMedia("(pointer: fine)").matches
          ? "W・S（↑・↓）で進む・A・D で横・←→ で向き・Shift で走る・ドラッグで見回す"
          : "ボタンで進む・向きを変える・ドラッグで見回す"
        : `地面：${year} 年ごろの古地図。ドラッグで回転・2 本指で拡大。「歩く」で地図の真ん中に立つ`
    }</div>`;
}

// ---------- 読み込み ----------
map.on("moveend", refresh);
(async () => {
  try {
    const r = await fetch("/data/maps.json");
    sheets = await r.json();
  } catch {
    showMsg("地図の一覧を読み込めませんでした");
    return;
  }
  const want = Number(params.get("era"));
  era = sheets.some((s) => decade(s.year) === want) ? want : pickEra();
  renderEras();
  refresh();
  applyFade();
})();
