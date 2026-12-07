import "leaflet/dist/leaflet.css";
import "./style.css";
import { mountAttribution } from "@advent/attribution";
import L from "leaflet";
import { sources } from "../lib/sources.js";

const $ = (id: string) => document.getElementById(id)!;
mountAttribution($("attribution"), sources, { lang: "ja" });

interface Stop {
  id: number;
  name: string;
  nameJa: string;
  asWritten: string;
  country: string;
  lat: number;
  lon: number;
  from: { y: number; m: number; d: number };
  to: { y: number; m: number; d: number };
  places: { name: string; modern: string; lat: number; lon: number }[];
  headline: string;
  sentences: { text: string; pid: string; quote: string; quoteOk: boolean }[];
  unmatchedNumbers: string[];
  passages: { pid: string; chapter: string; text: string }[];
  images: { thumb: string; w: number; h: number; title: string; date: string; artist: string; license: string; page: string; kind: "old" | "now" }[];
  world: { title: string; text: string; en: string; scope: "local" | "home" | "science" | "world"; date: string; yearOnly: boolean; url: string; field?: string; darwin: { pid: string; quote: string } | null }[];
  specimenCount: number;
  specimens: { key: number; name: string; kingdom: string | null; group: string; date: string | null; locality: string | null; institution: string | null; dataset: string | null; license: string; thumb: string | null }[];
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

// ---------- 地図 ----------
const map = L.map("map", { worldCopyJump: false, minZoom: 2, maxZoom: 12, zoomSnap: 0.5 }).setView([-15, -40], 2.5);
L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
  maxZoom: 12,
  className: "pop-tiles",
  attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors・位置：Wikidata',
}).addTo(map);

let stops: Stop[] = [];
/** 経度をつなげる（太平洋で 180° をまたいでも線が地図の反対側へ飛ばないよう、前の点から ±180° の中に） */
let lons: number[] = [];
let cur = 0;
const routeDone = L.polyline([], { color: "#ff5a5f", weight: 4, opacity: 0.95, lineCap: "round" }).addTo(map);
const routeAll = L.polyline([], { color: "#0b6e99", weight: 2, opacity: 0.55, dashArray: "2 8", lineCap: "round" }).addTo(map);
const dots = L.layerGroup().addTo(map);
const ship = L.marker([0, 0], {
  interactive: false,
  zIndexOffset: 1000,
  icon: L.divIcon({
    className: "ship",
    html: `<svg viewBox="0 0 40 40" aria-hidden="true"><path class="hull" d="M6 26h28l-5 7H11z"/><path class="mast" d="M20 4v22"/><path class="sail" d="M21 6c7 3 9 9 8 17H21z"/><path class="sail2" d="M19 9c-5 3-7 8-6 14h6z"/><path class="flag" d="M20 4l6 2-6 2z"/></svg>`,
    iconSize: [40, 40],
    iconAnchor: [20, 30],
  }),
}).addTo(map);

function draw() {
  lons = [];
  stops.forEach((s, i) => {
    let lon = s.lon;
    if (i) while (lon - lons[i - 1] > 180) lon -= 360;
    if (i) while (lon - lons[i - 1] < -180) lon += 360;
    lons.push(lon);
  });
  routeAll.setLatLngs(stops.map((s, i) => [s.lat, lons[i]]));
  dots.clearLayers();
  stops.forEach((s, i) => {
    L.circleMarker([s.lat, lons[i]], {
      radius: s.specimenCount ? 6 : 4,
      color: "#ffffff",
      weight: 2,
      fillColor: s.specimenCount ? "#2bb673" : "#ffb703",
      fillOpacity: 0.95,
    })
      .bindTooltip(`${s.id}. ${esc(s.nameJa)}`, { direction: "top", offset: [0, -4] })
      .on("click", () => go(i))
      .addTo(dots);
  });
}

// ---------- 地図の上の吹き出し（半透明）：絵・名前・年月・見出し・要約の初めの 2 文 ----------
// 吹き出しは Leaflet の吹き出しを使わず、地図の外の部品（.map-box の中、#map のとなり）に置く。
// Leaflet の地図は枠の外を切り取るので、地図の枠からはみ出せるように。地図が動いたら位置を合わせ直す
const popEl = $("pop");
const mapBox = popEl.parentElement as HTMLElement;
let popAt: L.LatLng | null = null;
let popClosed = false;
function popup(s: Stop, at: L.LatLng) {
  const im = s.images[0];
  const lead = s.sentences
    .slice(0, 2)
    .map((x) => esc(x.text))
    .join("");
  popEl.innerHTML = `
    <button type="button" class="pop-close" aria-label="閉じる">×</button>
    ${im ? `<figure><img src="${esc(im.thumb)}" alt="${esc(im.title)}" /><figcaption>${im.kind === "old" ? "当時の絵" : "今の写真"}${im.date ? `・${esc(im.date.slice(0, 12))}` : ""}</figcaption></figure>` : ""}
    <div class="pop-body">
      <p class="pop-when"><span class="pop-no">${s.id}</span>${when(s)}</p>
      <h3>${esc(s.nameJa)}</h3>
      ${s.headline ? `<p class="pop-head">${esc(s.headline)}</p>` : ""}
      <p class="pop-text">${lead}</p>
      ${s.world[0] ? `<p class="pop-world"><span class="chip ${s.world[0].scope}">${SCOPE[s.world[0].scope]}</span>${esc(wdate(s.world[0]))}・${esc(s.world[0].title)}</p>` : ""}
      <p class="pop-more">${s.specimenCount ? `<span class="chip">標本 ${s.specimenCount} 件</span>` : ""}くわしくは航海日誌へ</p>
    </div>`;
  popEl.querySelector(".pop-close")!.addEventListener("click", () => {
    popClosed = true;
    popEl.hidden = true;
  });
  popAt = at;
  popEl.hidden = false;
  placePop();
}
/** 寄港地の上に出す。上に場所がなければ下に。左右は画面からはみ出さないよう寄せる（地図の枠からははみ出してよい） */
function placePop() {
  if (!popAt || popEl.hidden) return;
  const p = map.latLngToContainerPoint(popAt);
  const mr = map.getContainer().getBoundingClientRect(),
    br = mapBox.getBoundingClientRect();
  // 寄港地が地図の外に出たら隠す
  const inside = p.x >= 0 && p.y >= 0 && p.x <= mr.width && p.y <= mr.height;
  popEl.style.visibility = inside ? "" : "hidden";
  const x = p.x + (mr.left - br.left),
    y = p.y + (mr.top - br.top);
  const w = popEl.offsetWidth,
    h = popEl.offsetHeight;
  const below = y - h - 26 < -br.top + 8 && y + h + 26 < innerHeight - br.top; // 上が画面の外になるなら下へ
  const minX = -br.left + 8 + w / 2,
    maxX = innerWidth - br.left - 8 - w / 2;
  popEl.style.left = `${Math.max(minX, Math.min(maxX, x))}px`;
  popEl.style.top = `${below ? y + 22 : y - 26}px`;
  popEl.classList.toggle("below", below);
  // しっぽ（寄港地を指す三角）の位置
  popEl.style.setProperty("--tail", `${x - Math.max(minX, Math.min(maxX, x)) + w / 2}px`);
}
map.on("move zoom resize", placePop);
addEventListener("resize", placePop);
addEventListener("scroll", placePop, { passive: true });

// このころの世界
const SCOPE = { local: "この国では", home: "イギリスでは", science: "科学では", world: "世界では" } as const;
const wdate = (w: { date: string; yearOnly: boolean }) => {
  const [y, m, d] = w.date.split("-").map(Number);
  return w.yearOnly || !m ? `${y} 年` : `${y} 年 ${m} 月${d ? ` ${d} 日` : ""}`;
};
function worldHtml(s: Stop): string {
  if (!s.world.length) return "";
  const groups = (["local", "home", "science", "world"] as const)
    .map((sc) => {
      const ws = s.world.filter((w) => w.scope === sc);
      if (!ws.length) return "";
      return `<div class="wgroup ${sc}"><p class="wlabel">${SCOPE[sc]}${sc === "home" ? "<small>（ビーグル号の母国）</small>" : ""}</p>${ws
        .map(
          (w, k) => `<div class="wcard">
            <p class="wdate">${esc(wdate(w))}</p>
            <h4>${esc(w.title)}${w.field ? `<small>${esc(w.field)}</small>` : ""}</h4>
            <p>${esc(w.text)} <button type="button" class="q" aria-expanded="false">原文</button></p>
            <blockquote lang="en" hidden>“${esc(w.en)}” <a href="${esc(w.url)}" target="_blank" rel="noopener">Wikipedia</a></blockquote>
            ${w.darwin ? `<p class="wdarwin"><b>ダーウィンも書いている</b><span lang="en">“${esc(w.darwin.quote)}”</span></p>` : ""}
          </div>`,
        )
        .join("")}</div>`;
    })
    .join("");
  return `<h3>このころの世界 <small>${when(s)}ごろ・Wikidata と Wikipedia の年の記事から</small></h3><div class="world">${groups}</div>`;
}

// ---------- 寄港地へ ----------
const fmtYm = (t: { y: number; m: number; d: number }) => `${t.y} 年 ${t.m} 月${t.d ? ` ${t.d} 日` : ""}`;
function when(s: Stop) {
  const a = fmtYm(s.from),
    b = fmtYm(s.to);
  return a === b ? a : `${a}〜${s.to.y === s.from.y ? b.replace(`${s.to.y} 年 `, "") : b}`;
}

let anim = 0;
function go(i: number, fly = true) {
  i = Math.max(0, Math.min(stops.length - 1, i));
  const from = cur;
  cur = i;
  const s = stops[i];
  ($("slider") as HTMLInputElement).value = String(i + 1);
  $("when").innerHTML = `<b>${s.id}</b><span>/ ${stops.length}</span> ${when(s)}`;
  routeDone.setLatLngs(stops.slice(0, i + 1).map((x, k) => [x.lat, lons[k]]));
  // 船：前の寄港地から航路にそって動かす（隣どうしのときだけ）
  cancelAnimationFrame(anim);
  const a = L.latLng(stops[from].lat, lons[from]),
    b = L.latLng(s.lat, lons[i]);
  if (Math.abs(i - from) === 1) {
    const t0 = performance.now(),
      dur = 900;
    const step = (t: number) => {
      const k = Math.min(1, (t - t0) / dur),
        e = k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2;
      ship.setLatLng([a.lat + (b.lat - a.lat) * e, a.lng + (b.lng - a.lng) * e]);
      if (k < 1) anim = requestAnimationFrame(step);
    };
    anim = requestAnimationFrame(step);
  } else ship.setLatLng(b);
  if (fly) {
    const dist = a.distanceTo(b);
    const z = Math.max(map.getZoom(), dist > 3e6 ? 3 : 4);
    map.flyTo(b, Math.min(z, 6), { duration: dist > 3e6 ? 1.2 : 0.8 });
  }
  renderLog(s);
  popClosed = false;
  popEl.hidden = true;
  // 船が着いたころに吹き出しを出す
  setTimeout(() => cur === i && !popClosed && popup(s, b), Math.abs(i - from) === 1 ? 950 : 50);
  history.replaceState(null, "", `#${s.id}`);
}

function renderLog(s: Stop) {
  const sent = s.sentences
    .map(
      (x, k) =>
        `<li><span>${esc(x.text)}</span> <button type="button" class="q" data-k="${k}" aria-expanded="false">原文</button><blockquote lang="en" hidden>“${esc(x.quote)}”${x.quoteOk ? "" : ` <em class="warn">（本文に見つからない引用）</em>`}</blockquote></li>`,
    )
    .join("");
  const places = s.places
    .map((p) => (p.name === p.modern ? esc(p.name) : `${esc(p.modern)}<i lang="en">（${esc(p.name)}）</i>`))
    .join("・");
  const sp = s.specimens
    .map(
      (x) => `<li class="sp">
        <a href="https://www.gbif.org/occurrence/${x.key}" target="_blank" rel="noopener">
          ${x.thumb ? `<img src="${esc(x.thumb)}" alt="" loading="lazy" />` : `<span class="noimg">${x.kingdom === "Plantae" ? "植物" : x.kingdom === "Animalia" ? "動物" : "標本"}</span>`}
          <b lang="la">${esc(x.name || "（学名の記録なし）")}</b>
        </a>
        <small>${esc([x.group, (x.date ?? "").slice(0, 10), x.institution].filter(Boolean).join("・"))}${x.license ? `・${esc(x.license)}` : ""}</small>
      </li>`,
    )
    .join("");
  const passages = s.passages
    .map((p) => `<details><summary>第 ${p.pid.split("-")[0]} 章「${esc(p.chapter)}」の段落</summary><p lang="en">${esc(p.text)}</p></details>`)
    .join("");
  $("log").innerHTML = `
    <p class="log-when">${when(s)}</p>
    <h2>${esc(s.nameJa)}</h2>
    <p class="log-en" lang="en">${esc(s.asWritten)}${s.asWritten !== s.name ? ` → ${esc(s.name)}` : ""}${s.country ? `, ${esc(s.country)}` : ""}</p>
    ${s.headline ? `<p class="headline">${esc(s.headline)}</p>` : ""}
    <ol class="sentences">${sent}</ol>
    ${s.unmatchedNumbers.length ? `<p class="warn small">本文にない数字があります（${s.unmatchedNumbers.map(esc).join("・")}）</p>` : ""}
    <p class="small muted">ここで出てくる場所：${places}</p>
    ${
      s.images.length
        ? `<div class="gallery">${s.images
            .map(
              (im) =>
                `<figure><a href="${esc(im.page)}" target="_blank" rel="noopener"><img src="${esc(im.thumb)}" alt="${esc(im.title)}" loading="lazy" /></a><figcaption><b>${im.kind === "old" ? "当時の絵" : "今の写真"}</b> ${esc(im.title)}${im.date ? `（${esc(im.date.slice(0, 20))}）` : ""}<br /><small>${esc(im.artist || "作者不明")}・${esc(im.license)}・Wikimedia Commons</small></figcaption></figure>`,
            )
            .join("")}</div>`
        : ""
    }
    ${worldHtml(s)}
    <h3>英語の原文 <small>『The Voyage of the Beagle』1845 年</small></h3>
    ${passages}
    <h3>ここで集めた標本 <small>${s.specimenCount ? `${s.specimenCount} 件${s.specimenCount > s.specimens.length ? `（うち ${s.specimens.length} 件）` : ""}・GBIF` : ""}</small></h3>
    ${s.specimenCount ? `<ul class="sps">${sp}</ul>` : `<p class="muted small">この寄港地に割り当てた標本の記録はありません</p>`}`;
  for (const b of $("log").querySelectorAll<HTMLButtonElement>("button.q"))
    b.onclick = () => {
      const q = (b.nextElementSibling ?? b.parentElement!.nextElementSibling) as HTMLElement;
      q.hidden = !q.hidden;
      b.setAttribute("aria-expanded", String(!q.hidden));
    };
}

// ---------- 操作 ----------
$("prev").onclick = () => (stopPlay(), go(cur - 1));
$("next").onclick = () => (stopPlay(), go(cur + 1));
($("slider") as HTMLInputElement).oninput = (e) => (stopPlay(), go(Number((e.target as HTMLInputElement).value) - 1));
addEventListener("keydown", (e) => {
  if (e.target instanceof HTMLInputElement) return;
  if (e.key === "ArrowRight") (stopPlay(), go(cur + 1));
  if (e.key === "ArrowLeft") (stopPlay(), go(cur - 1));
});
let timer = 0;
function stopPlay() {
  clearInterval(timer);
  timer = 0;
  $("play").setAttribute("aria-pressed", "false");
  $("play").querySelector("span")!.textContent = "航海を再生";
}
$("play").onclick = () => {
  if (timer) return stopPlay();
  $("play").setAttribute("aria-pressed", "true");
  $("play").querySelector("span")!.textContent = "止める";
  if (cur >= stops.length - 1) go(0);
  timer = window.setInterval(() => {
    if (cur >= stops.length - 1) return stopPlay();
    go(cur + 1);
  }, 2600);
};

function renderYears() {
  const el = $("years");
  const n = stops.length;
  el.innerHTML = [1832, 1833, 1834, 1835, 1836]
    .map((y) => {
      const i = stops.findIndex((s) => s.from.y >= y);
      return i < 0 ? "" : `<span style="left:${((i / (n - 1)) * 100).toFixed(1)}%">${y}</span>`;
    })
    .join("");
}

(async () => {
  const r = await fetch("/data/voyage.json");
  stops = (await r.json()).stops;
  ($("slider") as HTMLInputElement).max = String(stops.length);
  draw();
  renderYears();
  const want = Number(location.hash.slice(1));
  const i = stops.findIndex((s) => s.id === want);
  go(i >= 0 ? i : 0, false);
  map.setView([stops[cur].lat, lons[cur]], 3);
})();
