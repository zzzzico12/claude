import "./style.css";
import "leaflet/dist/leaflet.css";
import L from "leaflet";
import { mountAttribution } from "@advent/attribution";
import { CATEGORY, countryJa, navStatus, typeName, type Category } from "../lib/ais.js";
import { distanceKm, knToKmh } from "../lib/geo.js";
import { PLACES } from "../lib/places.js";
import type { Ship } from "../lib/ships.js";
import { sources } from "../lib/sources.js";

const $ = (id: string) => document.getElementById(id) as HTMLElement;
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
mountAttribution($("attribution"), sources, { lang: "ja" });
if ("serviceWorker" in navigator && location.hostname !== "localhost") navigator.serviceWorker.register("/sw.js").catch(() => {});

type PortInfo = { name: string; lat: number | null; lon: number | null };
let ships: Ship[] = [];
let ports: Record<string, PortInfo> = {};
let dataTime = 0;

// ---------- 状態：押した船、AI に聞いて見つかった船 ----------
// URL：?s=<MMSI>（その船を選んで開く）、?v=緯度,経度,ズーム
const params = new URLSearchParams(location.search);
let selected: number | null = Number(params.get("s")) || null;
let hits: Set<number> | null = null;
const v = (params.get("v") ?? "").split(",").map(Number);
const start: [number, number, number] = v.length === 3 && v.every(Number.isFinite) ? [v[0], v[1], v[2]] : [59.82, 24.85, 9];

// ---------- 地図 ----------
const map = L.map("map", { zoomControl: true }).setView([start[0], start[1]], start[2]);
L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 18, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors・船：Fintraffic / digitraffic.fi（CC BY 4.0）' }).addTo(map);
const shipLayer = L.layerGroup().addTo(map);
const routeLayer = L.layerGroup().addTo(map);
let meMarker: L.Marker | null = null;
// 画面の並び（CSS）が決まってから、地図の大きさを合わせ直す
requestAnimationFrame(() => map.invalidateSize());
addEventListener("resize", () => map.invalidateSize());
map.on("moveend", () => {
  const c = map.getCenter();
  const u = new URL(location.href);
  u.searchParams.set("v", `${c.lat.toFixed(3)},${c.lng.toFixed(3)},${map.getZoom()}`);
  history.replaceState(null, "", u);
});

// 港へ移動（見る場所を決めるのではなく、地図を動かすだけ）
$("jump").innerHTML =
  `<button type="button" data-gps><span aria-hidden="true">◎</span> 現在地</button>` +
  PLACES.filter((p, i, a) => a.findIndex((q) => q.port === p.port) === i)
    .map((p) => `<button type="button" data-i="${PLACES.indexOf(p)}">${esc(p.name.replace(/（.*?）/, ""))}</button>`)
    .join("");
$("jump").addEventListener("click", (e) => {
  const b = (e.target as HTMLElement).closest<HTMLButtonElement>("button");
  if (!b) return;
  if (b.dataset.gps != null) return useGps();
  const p = PLACES[Number(b.dataset.i)];
  map.setView([p.lat, p.lon], 12);
});

function useGps() {
  if (!navigator.geolocation) return alert("この端末では現在地を使えません");
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      const { latitude: lat, longitude: lon } = pos.coords;
      const nearest = Math.min(...PLACES.map((p) => distanceKm(lat, lon, p.lat, p.lon)));
      if (nearest > 300) return alert(`現在地はフィンランドの海から遠いようです（いちばん近い港まで ${Math.round(nearest).toLocaleString()} km）。港の名前を押して地図を動かしてください。`);
      meMarker?.remove();
      meMarker = L.marker([lat, lon], {
        icon: L.divIcon({ className: "me-icon", html: `<svg width="18" height="18" viewBox="-9 -9 18 18"><circle r="7" fill="#fff" stroke="#0b6e99" stroke-width="3"/><circle r="2.5" fill="#0b6e99"/></svg>`, iconSize: [18, 18] }),
        interactive: false,
      })
        .addTo(map)
        .bindTooltip("現在地", { permanent: true, direction: "right", offset: [10, 0], className: "me-label" });
      map.setView([lat, lon], 12);
    },
    () => alert("現在地を使えませんでした（位置情報の許可を確かめてください）"),
    { enableHighAccuracy: true, timeout: 10_000 },
  );
}

function icon(s: Ship, on: boolean, hit: boolean): L.DivIcon {
  const color = CATEGORY[s.cat].color;
  const size = on ? 32 : hit ? 26 : 20;
  const ring = on ? `<circle r="11" fill="none" stroke="#0b6e99" stroke-width="3"/>` : hit ? `<circle r="10" fill="none" stroke="#e3a008" stroke-width="3"/>` : "";
  // 動いている船は進む向きの矢印、止まっている船は丸
  const shape = s.sog >= 0.5 ? `<path d="M0,-8 L5,6 L0,3 L-5,6 Z" fill="${color}" stroke="#fff" stroke-width="1.2" transform="rotate(${s.heading ?? s.cog})"/>` : `<circle r="4.5" fill="${color}" stroke="#fff" stroke-width="1.2"/>`;
  return L.divIcon({ className: "ship-icon", html: `<svg width="${size}" height="${size}" viewBox="-12 -12 24 24">${ring}${shape}</svg>`, iconSize: [size, size] });
}

function drawMap() {
  shipLayer.clearLayers();
  for (const s of ships) {
    const on = s.mmsi === selected,
      hit = !!hits?.has(s.mmsi);
    // AI で探しているときは、見つからなかった船を薄く
    const m = L.marker([s.lat, s.lon], { icon: icon(s, on, hit), zIndexOffset: on ? 900 : hit ? 500 : 0, opacity: hits && !hit && !on ? 0.35 : 1 });
    m.bindTooltip(`<b>${esc(s.name)}</b><br>${esc(shortRoute(s))}`, { direction: "top", offset: [0, -8] });
    m.on("click", () => select(s.mmsi));
    m.addTo(shipLayer);
  }
  // 押した船：どこから → 今 → どこへ を線で
  routeLayer.clearLayers();
  const s = ships.find((x) => x.mmsi === selected);
  if (s) {
    const f = s.from ? ports[s.from] : null,
      t = s.to ? ports[s.to] : null;
    if (f?.lat != null && f.lon != null) L.polyline([[f.lat, f.lon], [s.lat, s.lon]], { color: CATEGORY[s.cat].color, weight: 2, opacity: 0.6, dashArray: "2 6" }).addTo(routeLayer);
    if (t?.lat != null && t.lon != null) L.polyline([[s.lat, s.lon], [t.lat, t.lon]], { color: CATEGORY[s.cat].color, weight: 3, opacity: 0.85, dashArray: "8 6" }).addTo(routeLayer);
  }
}

function drawLegend() {
  const n = new Map<Category, number>();
  for (const s of ships) n.set(s.cat, (n.get(s.cat) ?? 0) + 1);
  $("legend").innerHTML = (Object.keys(CATEGORY) as Category[])
    .filter((c) => n.get(c))
    .map((c) => `<span><i style="background:${CATEGORY[c].color}"></i>${CATEGORY[c].ja} ${n.get(c)}</span>`)
    .join("");
}

// ---------- ことばにする ----------
const HEL = new Intl.DateTimeFormat("ja-JP", { timeZone: "Europe/Helsinki", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
const time = (t: number | null) => (t ? `${HEL.format(t)}` : "—");
/** フィンランドが日本より何時間遅いか（冬は7、夏時間は6） */
const lag = () => {
  const h = (tz: string) => Number(new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "numeric", hourCycle: "h23" }).format(new Date()));
  return (h("Asia/Tokyo") - h("Europe/Helsinki") + 24) % 24;
};
const pname = (c: string | null | undefined) => (c ? (ports[c]?.name ?? c) : null);
const ago = (t: number) => {
  const m = Math.round((dataTime - t) / 60_000);
  return m <= 1 ? "今" : m < 60 ? `${m}分前` : `${Math.floor(m / 60)}時間${m % 60 ? `${m % 60}分` : ""}前`;
};

/** マウスを乗せたときの短い行き先 */
function shortRoute(s: Ship): string {
  const c = s.call;
  if (c?.state === "in") return `${pname(c.port)}に停泊中${c.next ? ` → 次は${pname(c.next)}` : ""}`;
  if (c?.state === "to") return `${c.prev ? `${pname(c.prev)} → ` : ""}${pname(c.port)}`;
  if (c?.state === "left") return `${pname(c.port)} → ${pname(c.next ?? s.destCode) ?? "?"}`;
  if (s.dest === "port" && s.destRoute) return s.destRoute.map((x) => pname(x)).join(" ⇄ ");
  if (s.dest === "port") return `→ ${pname(s.destCode)}`;
  return CATEGORY[s.cat].ja;
}

/** いちばん知りたいこと：どこから → どこへ（大きく）と、その下の時刻・出どころ */
function routeHtml(s: Ship): string {
  const c = s.call;
  const tag = (src: "portcall" | "ais") =>
    src === "portcall" ? `<span class="src" title="港への入港の届け出（Portnet）">公式の届け出</span>` : `<span class="src" title="船が自分で送っている行き先（乗組員の手入力なので、古いこともある）">船が送る行き先</span>`;
  const p = (x: string | null | undefined) => esc(pname(x) ?? "?");
  const ar = `<span class="arrow">→</span>`;
  const line = (route: string, when = "") => `<div class="route">${route}</div>${when ? `<div class="when">${when}</div>` : ""}`;
  if (c?.state === "in") return line(`${c.prev ? `${p(c.prev)}${ar}` : ""}${p(c.port)}<span class="state">停泊中</span>${c.next ? `${ar}${p(c.next)}` : ""}`, `${c.berth ? `岸壁 ${esc(c.berth)}・` : ""}出る予定 ${time(c.etd)}${tag("portcall")}`);
  if (c?.state === "to") return line(`${c.prev ? `${p(c.prev)}${ar}` : ""}${p(c.port)}`, `着く予定 ${time(c.eta)}${tag("portcall")}`);
  if (c?.state === "left") return line(`${p(c.port)}${ar}${p(c.next ?? s.destCode)}`, `${time(c.atd)} に出た${tag("portcall")}`);
  // 船が送る着く予定は、古いまま（前の航海のもの）のことが多いので、前の日〜2週間先のものだけ出す
  const etaOk = s.aisEta != null && s.aisEta > dataTime - 86400_000 && s.aisEta < dataTime + 14 * 86400_000;
  if (s.dest === "port" && s.destRoute) return line(s.destRoute.map((x) => p(x)).join(`<span class="arrow">⇄</span>`), `航路${tag("ais")}`);
  if (s.dest === "port") return line(`${ar}${p(s.destCode)}`, `${etaOk ? `着く予定 ${time(s.aisEta)}` : "行き先"}${tag("ais")}`);
  if (s.dest === "work") return line(`<span class="unknown">作業中・指示待ち</span>`, `「${esc(s.destRaw ?? "")}」`);
  if (s.dest === "unknown") return line(`<span class="unknown">行き先「${esc(s.destRaw ?? "")}」</span>`, "港の名前に直せませんでした");
  return line(`<span class="unknown">行き先は送られていません</span>`);
}

const sizeText = (s: Ship) => (s.lengthM ? `全長 ${s.lengthM} m${s.widthM ? `・幅 ${s.widthM} m` : ""}` : "大きさ不明");
function movingText(s: Ship) {
  const st = navStatus(s.nav);
  return s.sog >= 0.5 ? `${s.sog.toFixed(1)} ノット（${Math.round(knToKmh(s.sog))} km/h）で航行中` : st.moving === false ? st.ja : "止まっている";
}

// ---------- 押した船の欄 ----------
function panelHtml(s: Ship): string {
  const st = navStatus(s.nav);
  const rows: [string, string][] = [
    ["種類", typeName(s.type)],
    ["状態", `${st.ja}・${s.sog.toFixed(1)} ノット・向き ${Math.round(s.heading ?? s.cog)}°`],
    ["喫水", s.draughtM ? `${s.draughtM} m` : "—"],
    ["船が送る行き先", s.destRaw ? `「${esc(s.destRaw)}」${s.destRoute ? ` → 航路 ${s.destRoute.map((c) => esc(pname(c) ?? c)).join(" ⇄ ")}` : s.destCode ? ` → ${esc(pname(s.destCode) ?? "")}（${s.destCode}）` : ""}` : "—"],
    ["届け出の代理店", s.call?.agent ? esc(s.call.agent) : "—"],
    ["識別", `MMSI ${s.mmsi}${s.imo ? `・IMO ${s.imo}` : ""}${s.callSign ? `・呼出符号 ${esc(s.callSign)}` : ""}`],
    ["位置", `${ago(s.t)}の位置（時刻は現地時間。日本より${lag()}時間遅い）`],
  ];
  return `<div class="panel-head" style="--c:${CATEGORY[s.cat].color}"><span class="tag">${CATEGORY[s.cat].ja}</span><button type="button" class="close" id="close" aria-label="閉じる">×</button></div>
    <h2 class="ship-name">${esc(s.name)}</h2>
    <p class="meta">${esc(countryJa(s.flag) ?? "国不明")}・${sizeText(s)}・${movingText(s)}</p>
    ${routeHtml(s)}
    <div class="detail"><dl>${rows.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join("")}</dl>
    <button type="button" class="go" id="explain-btn">AI に、この船のことを聞く</button>
    <p class="muted small">AI（Claude）が、上のデータだけを使って説明します。全体で1日10回まで（1人3回）。</p>
    <div class="explain" id="explain"></div></div>`;
}

function renderPanel() {
  const s = ships.find((x) => x.mmsi === selected);
  $("intro").hidden = !!s;
  $("panel").hidden = !s;
  if (!s) return;
  // 説明を出しているあいだ（30秒ごとの更新）は、説明を消さない
  const keep = $("panel").dataset.mmsi === String(s.mmsi) ? $("explain")?.innerHTML : "";
  $("panel").dataset.mmsi = String(s.mmsi);
  $("panel").innerHTML = panelHtml(s);
  if (keep) $("explain").innerHTML = keep;
  $("close").onclick = () => select(null);
  $("explain-btn").onclick = () => void explain(s.mmsi);
}

function render() {
  drawMap();
  drawLegend();
  renderPanel();
  $("intro-note").textContent = dataTime ? `フィンランドの海の船 ${ships.length.toLocaleString()}隻（${HEL.format(dataTime)} 現地時間の位置。30秒ごとに更新）` : "読み込んでいます…";
  const u = new URL(location.href);
  if (selected) u.searchParams.set("s", String(selected));
  else u.searchParams.delete("s");
  history.replaceState(null, "", u);
}

function select(mmsi: number | null, pan = false) {
  selected = mmsi;
  render();
  const s = ships.find((x) => x.mmsi === mmsi);
  if (s && pan) map.setView([s.lat, s.lon], Math.max(map.getZoom(), 11));
  // スマホでは、地図の下に出た欄へ
  if (s && matchMedia("(max-width: 900px)").matches) $("panel").scrollIntoView({ behavior: "smooth", block: "start" });
}

// ---------- データ ----------
async function load() {
  try {
    const r = await fetch("/api/ships");
    const j = (await r.json()) as { time: number; ships: Ship[]; ports: Record<string, PortInfo>; error?: string };
    if (!r.ok) throw new Error(j.error);
    ships = j.ships;
    ports = j.ports;
    dataTime = j.time;
    render();
  } catch (err) {
    $("intro-note").innerHTML = `<span class="warn">船のデータを読めませんでした（${esc((err as Error).message || "")}）。しばらくして試してください。</span>`;
  }
}
await load();
setInterval(() => {
  if (!document.hidden) void load();
}, 30_000);
if (selected && !params.get("v")) {
  const s = ships.find((x) => x.mmsi === selected);
  if (s) map.setView([s.lat, s.lon], 12);
}

// ---------- AI ----------
/** AI に渡す「見ているところ」：地図の真ん中（近くの港があればその港） */
function viewpoint() {
  const c = map.getCenter();
  const near = PLACES.map((p) => ({ p, d: distanceKm(c.lat, c.lng, p.lat, p.lon) })).sort((a, b) => a.d - b.d)[0];
  return { lat: c.lat, lon: c.lng, name: near.d < 30 ? `${near.p.name.replace(/（.*?）/, "")}のあたり（地図の真ん中）` : "地図の真ん中", port: near.d < 30 ? near.p.port : undefined };
}
/**
 * AI の答え（Markdown）を HTML にする。先に全体をエスケープしてから記号を変えるので、AI の文に HTML が入っても実行されない。
 * 見出し（#）・太字（**）・斜体（*）・コード（`）・リンク（http/https だけ）・箇条書き（- * ・）・番号つき（1.）・表（| a | b |）・区切り線・段落
 */
function paragraphs(t: string): string {
  const inline = (x: string) =>
    esc(x)
      .replace(/`([^`]+)`/g, "<code>$1</code>")
      .replace(/\*\*(.+?)\*\*|__(.+?)__/g, (_, a, b) => `<b>${a ?? b}</b>`)
      .replace(/(^|[^*])\*([^*\s][^*]*?)\*(?!\*)/g, "$1<i>$2</i>")
      .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
  const lines = t.replace(/\r/g, "").split("\n");
  const out: string[] = [];
  let para: string[] = [];
  const flushPara = () => {
    if (para.length) out.push(`<p>${para.map(inline).join("<br>")}</p>`);
    para = [];
  };
  for (let k = 0; k < lines.length; k++) {
    const line = lines[k].trim();
    if (!line) {
      flushPara();
      continue;
    }
    const head = line.match(/^(#{1,6})\s+(.*)$/);
    if (head) {
      flushPara();
      out.push(`<h4 class="md-h">${inline(head[2])}</h4>`);
      continue;
    }
    if (/^([-*_])(\s*\1){2,}$/.test(line)) {
      flushPara();
      out.push("<hr>");
      continue;
    }
    // 表：| で始まる行が続き、2 行目が区切り（|---|---|）
    if (line.startsWith("|") && /^\|?\s*:?-{2,}/.test(lines[k + 1]?.trim() ?? "")) {
      flushPara();
      const cells = (l: string) => l.trim().replace(/^\||\|$/g, "").split("|").map((c) => inline(c.trim()));
      const headCells = cells(line);
      const rows: string[][] = [];
      k += 2;
      while (k < lines.length && lines[k].trim().startsWith("|")) rows.push(cells(lines[k++]));
      k--;
      out.push(`<div class="md-table"><table><thead><tr>${headCells.map((c) => `<th>${c}</th>`).join("")}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`);
      continue;
    }
    // 箇条書き・番号つき：同じ種類の行が続くあいだ 1 つのリストに
    const ul = /^[-*+・]\s+(.*)$/,
      ol = /^\d+[.)．]\s+(.*)$/;
    const kind = ul.test(line) ? "ul" : ol.test(line) ? "ol" : null;
    if (kind) {
      flushPara();
      const re = kind === "ul" ? ul : ol;
      const items: string[] = [];
      while (k < lines.length && re.test(lines[k].trim())) items.push(inline(lines[k++].trim().match(re)![1]));
      k--;
      out.push(`<${kind}>${items.map((x) => `<li>${x}</li>`).join("")}</${kind}>`);
      continue;
    }
    para.push(line);
  }
  flushPara();
  return out.join("");
}
const check = (un: string[], cached?: boolean) =>
  `<p class="small">${un.length ? `<span class="warn">⚠ データと照合できなかった数字：${esc(un.join(", "))}</span>` : `<span class="ok">✓ 文章の数字は、データの数字と一致しました</span>`}${cached ? `<span class="muted">（前の答えを使い回しました）</span>` : ""}</p>`;

async function explain(mmsi: number) {
  const btn = $("explain-btn") as HTMLButtonElement;
  btn.disabled = true;
  $("explain").innerHTML = `<p class="muted">データを読んでいます…</p>`;
  try {
    const r = await fetch("/api/explain", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ mmsi, place: viewpoint() }) });
    const j = await r.json();
    if (!r.ok) throw new Error(j.error);
    if (selected === mmsi) $("explain").innerHTML = paragraphs(j.text) + check(j.unmatchedNumbers, j.cached);
  } catch (err) {
    if (selected === mmsi) $("explain").innerHTML = `<p class="warn">${esc((err as Error).message || "説明を作れませんでした")}</p>`;
  } finally {
    if ($("explain-btn")) ($("explain-btn") as HTMLButtonElement).disabled = false;
  }
}

const EXAMPLES = ["タリンへ行く船は？", "いちばん大きい船は？", "今ヘルシンキに停泊している客船は？", "ロシアの港へ向かうタンカーは？", "近くで動いているタグボートは？"];
$("examples").innerHTML = EXAMPLES.map((x) => `<button type="button">${esc(x)}</button>`).join("");
$("examples").addEventListener("click", (e) => {
  const b = (e.target as HTMLElement).closest("button");
  if (!b) return;
  ($("q") as HTMLInputElement).value = b.textContent ?? "";
  void ask();
});
$("ask-form").addEventListener("submit", (e) => {
  e.preventDefault();
  void ask();
});

/** 見つかった船のカード（横にすべらせて見る） */
function shipGlyph(s: Ship): string {
  const c = CATEGORY[s.cat].color;
  return s.sog >= 0.5
    ? `<svg viewBox="-12 -12 24 24" aria-hidden="true"><path d="M0,-9 L6,7 L0,3.5 L-6,7 Z" fill="${c}" stroke="#fff" stroke-width="1.5" transform="rotate(${s.heading ?? s.cog})"/></svg>`
    : `<svg viewBox="-12 -12 24 24" aria-hidden="true"><circle r="6" fill="${c}" stroke="#fff" stroke-width="1.5"/></svg>`;
}
function cardsHtml(list: Ship[], count: number): string {
  if (!list.length) return "";
  return `<div class="cards-head"><b>見つかった船</b><span>${list.length < count ? `上から ${list.length} 隻（全部で ${count} 隻）` : `${count} 隻`}・横にすべらせて見る</span>
    <span class="cards-nav"><button type="button" class="cn" data-dir="-1" aria-label="前の船">‹</button><button type="button" class="cn" data-dir="1" aria-label="次の船">›</button></span></div>
    <ol class="cards" id="cards">${list
      .map(
        (s, i) => `<li><button type="button" class="card" data-mmsi="${s.mmsi}" style="--c:${CATEGORY[s.cat].color}">
          <span class="card-top"><span class="tag">${CATEGORY[s.cat].ja}</span><span class="card-n">${i + 1}/${list.length}</span></span>
          <span class="card-name">${shipGlyph(s)}<b>${esc(s.name)}</b></span>
          <span class="card-route">${esc(shortRoute(s))}</span>
          <span class="card-meta">${esc(movingText(s))}</span>
          <span class="card-meta">${esc(sizeText(s))}</span>
          <span class="card-go">地図で見る ›</span>
        </button></li>`,
      )
      .join("")}</ol>`;
}
function setupCards() {
  const box = document.getElementById("cards");
  if (!box) return;
  for (const b of document.querySelectorAll<HTMLButtonElement>(".cn"))
    b.onclick = () => box.scrollBy({ left: Number(b.dataset.dir) * (box.clientWidth * 0.8), behavior: "smooth" });
}

async function ask() {
  const q = ($("q") as HTMLInputElement).value.trim();
  if (!q) return;
  const btn = $("ask-btn") as HTMLButtonElement;
  btn.disabled = true;
  $("ask-out").hidden = false;
  $("ask-out").innerHTML = `<p class="muted">探しています…</p>`;
  try {
    const r = await fetch("/api/ask", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ question: q, place: viewpoint() }) });
    const j = await r.json();
    if (!r.ok) throw new Error(j.error);
    hits = new Set<number>(j.mmsis);
    // カードは、コードが並べた順（質問の「大きい順」「近い順」など）に
    const byMmsi = new Map(ships.map((s) => [s.mmsi, s]));
    const found = (j.mmsis as number[]).map((m) => byMmsi.get(m)).filter((s): s is Ship => !!s);
    $("ask-out").innerHTML =
      `<p class="understood">AI の理解：${esc(j.understood)}（見つかった船 ${j.count}隻。地図で光らせています）</p>${paragraphs(j.text)}${check(j.unmatchedNumbers, j.cached)}` +
      cardsHtml(found.slice(0, 30), j.count) +
      `<button type="button" class="clear" id="clear">探すのをやめる</button>`;
    setupCards();
    $("clear").onclick = () => {
      hits = null;
      $("ask-out").hidden = true;
      render();
    };
    render();
    const pts = found.map((s) => [s.lat, s.lon] as [number, number]);
    if (pts.length) map.fitBounds(L.latLngBounds(pts).pad(0.2), { maxZoom: 12 });
  } catch (err) {
    $("ask-out").innerHTML = `<p class="warn">${esc((err as Error).message || "探せませんでした")}</p>`;
  } finally {
    btn.disabled = false;
  }
}
$("ask-out").addEventListener("click", (e) => {
  const b = (e.target as HTMLElement).closest<HTMLButtonElement>("button[data-mmsi]");
  if (!b) return;
  for (const x of document.querySelectorAll(".card.on")) x.classList.remove("on");
  b.classList.add("on");
  select(Number(b.dataset.mmsi), true);
});
