import { mountAttribution } from "@advent/attribution";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { recommend, REQUIREMENTS, type Candidate, type Query, type Requirement } from "../lib/recommend.js";
import { COUNTRY_JA, PROVIDER_LABEL, REGIONS, type Provider } from "../lib/regions.js";
import { sources } from "../lib/sources.js";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const fmt = (x: number, d = 0) => x.toLocaleString("ja-JP", { maximumFractionDigits: d });

const PLACES = [
  { name: "東京", lat: 35.68, lon: 139.69 },
  { name: "大阪", lat: 34.69, lon: 135.5 },
  { name: "福岡", lat: 33.59, lon: 130.4 },
  { name: "ソウル", lat: 37.57, lon: 126.98 },
  { name: "シンガポール", lat: 1.35, lon: 103.82 },
  { name: "ロンドン", lat: 51.51, lon: -0.13 },
  { name: "ニューヨーク", lat: 40.71, lon: -74.0 },
  { name: "サンフランシスコ", lat: 37.77, lon: -122.42 },
  { name: "サンパウロ", lat: -23.55, lon: -46.63 },
];

/** ピクトグラム（線の SVG。色は文字と同じ currentColor） */
const svg = (d: string) => `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const PICTO = {
  // ゲーム機（リアルタイム）
  realtime: svg('<path d="M6 8h12a4 4 0 0 1 4 4v1a4 4 0 0 1-7 2.6L14 14h-4l-1 1.6A4 4 0 0 1 2 13v-1a4 4 0 0 1 4-4z"/><path d="M7 10.5v3M5.5 12h3"/><circle cx="16" cy="11" r=".6" fill="currentColor"/><circle cx="18" cy="13" r=".6" fill="currentColor"/>'),
  // ブラウザの窓（Web アプリ・API）
  web: svg('<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18"/><circle cx="6" cy="6.5" r=".5" fill="currentColor"/><circle cx="8.5" cy="6.5" r=".5" fill="currentColor"/><path d="M8 14l-2 2 2 2M16 14l2 2-2 2M13 13l-2 6"/>'),
  // 積み重ねた箱（バッチ・学習）
  batch: svg('<rect x="4" y="13" width="7" height="7" rx="1"/><rect x="13" y="13" width="7" height="7" rx="1"/><rect x="8.5" y="5" width="7" height="7" rx="1"/>'),
  // ピン（現在地）
  pin: svg('<path d="M12 21s-6-5.6-6-11a6 6 0 0 1 12 0c0 5.4-6 11-6 11z"/><circle cx="12" cy="10" r="2.2"/>'),
  // きらめき（AI）
  spark: svg('<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/><path d="M19 15l.7 1.8L21.5 17.5l-1.8.7L19 20l-.7-1.8-1.8-.7 1.8-.7z"/>'),
};

/** 使い方ごとの短い名前（ボタンに出す） */
const REQ_VIEW: Record<Requirement, { name: string; sub: string }> = {
  realtime: { name: "リアルタイム", sub: "ゲーム・通話" },
  web: { name: "Web アプリ・API", sub: "画面・API" },
  batch: { name: "バッチ・学習", sub: "遅延は気にしない" },
};
/** 使い方のボタンの棒：許せる遅延の長さを比べる（250ms を端にする。条件なしは端まで） */
const RTT_SCALE = 250;

// CO2 の色（少ない＝濃い緑 → 多い＝赤）。凡例・地図・一覧で使う
const BANDS = [
  { max: 100, color: "#1a7f4b", label: "〜100" },
  { max: 250, color: "#7cb342", label: "〜250" },
  { max: 400, color: "#f2c037", label: "〜400" },
  { max: 550, color: "#ef8a3a", label: "〜550" },
  { max: Infinity, color: "#d64541", label: "550〜" },
];
const colorOf = (g: number) => BANDS.find((b) => g < b.max)!.color;
/** 平均 100W で1年中動くサーバー1台（年 876 kWh）の CO2（kg） */
const SERVER_KWH = 876;
const yearKg = (g: number) => (g * SERVER_KWH) / 1000;

const state: Query & { placeName: string } = {
  placeName: "東京",
  lat: 35.68,
  lon: 139.69,
  requirement: "web",
  providers: ["gcp", "aws", "azure"],
  countries: null,
};
let showAll = false;

// ---------- 条件 ----------
const places = $("places");
for (const p of PLACES) {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "chip";
  b.textContent = p.name;
  b.addEventListener("click", () => setPlace(p.name, p.lat, p.lon));
  places.append(b);
}
$("geo").addEventListener("click", () => {
  navigator.geolocation?.getCurrentPosition(
    (pos) => setPlace("現在地", pos.coords.latitude, pos.coords.longitude),
    () => alert("現在地を取得できませんでした"),
  );
});

function renderReqs() {
  $("requirements").innerHTML = (Object.keys(REQUIREMENTS) as Requirement[])
    .map((k) => {
      const r = REQUIREMENTS[k],
        v = REQ_VIEW[k];
      const limit = r.maxRttMs ? `遅延 ${r.maxRttMs}ms 以内` : "遅延の条件なし";
      return `<button type="button" role="radio" aria-checked="${k === state.requirement}" data-k="${k}" class="req">
        <span class="req-icon">${PICTO[k]}</span><span class="req-name">${esc(v.name)}</span><span class="req-sub">${esc(v.sub)}</span>
        <span class="req-meter" aria-hidden="true"><i class="${r.maxRttMs ? "" : "open"}" style="width:${r.maxRttMs ? (r.maxRttMs / RTT_SCALE) * 100 : 100}%"></i></span>
        <span class="req-limit">${limit}</span></button>`;
    })
    .join("");
}
$("requirements").addEventListener("click", (e) => {
  const b = (e.target as HTMLElement).closest<HTMLButtonElement>("button[data-k]");
  if (!b) return;
  state.requirement = b.dataset.k as Requirement;
  renderReqs();
  update();
});

function renderProviders() {
  $("providers").innerHTML = (Object.keys(PROVIDER_LABEL) as Provider[])
    .map((p) => `<button type="button" class="chip prov-chip ${p}" aria-pressed="${state.providers.includes(p)}" data-p="${p}">${PROVIDER_LABEL[p]}</button>`)
    .join("");
}
$("providers").addEventListener("click", (e) => {
  const b = (e.target as HTMLElement).closest<HTMLButtonElement>("button[data-p]");
  if (!b) return;
  const p = b.dataset.p as Provider;
  const on = state.providers.includes(p);
  // すべて外すと候補がなくなるので、最後の1つは外せない
  if (on && state.providers.length === 1) return;
  state.providers = on ? state.providers.filter((x) => x !== p) : [...state.providers, p];
  renderProviders();
  update();
});

const countrySel = $<HTMLSelectElement>("country");
const countries = [...new Set(REGIONS.filter((r) => r.public !== false).map((r) => r.iso3))].sort((a, b) =>
  (COUNTRY_JA[a] ?? a).localeCompare(COUNTRY_JA[b] ?? b, "ja"),
);
countrySel.innerHTML =
  `<option value="">どこでもよい</option>` + countries.map((c) => `<option value="${c}">${esc(COUNTRY_JA[c] ?? c)} のみ</option>`).join("");
countrySel.addEventListener("change", () => {
  state.countries = countrySel.value ? [countrySel.value] : null;
  update();
});

$("legend").innerHTML =
  `<span class="lg-title">電力1kWhあたりの CO2（g）</span>` +
  BANDS.map((b) => `<span class="lg-item"><i style="background:${b.color}"></i>${b.label}</span>`).join("");

// ---------- 地図 ----------
const map = L.map("map", { worldCopyJump: true, minZoom: 1, zoomSnap: 0.25 }).setView([30, 140], 2);
L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
  maxZoom: 8,
  attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
}).addTo(map);
const layer = L.layerGroup().addTo(map);
const markers = new Map<string, L.CircleMarker>();
map.on("click", (e: L.LeafletMouseEvent) => setPlace("地図で選んだ場所", e.latlng.lat, ((e.latlng.lng + 540) % 360) - 180));

function setPlace(name: string, lat: number, lon: number) {
  Object.assign(state, { placeName: name, lat, lon });
  for (const b of places.querySelectorAll("button")) b.classList.toggle("active", b.textContent === name);
  update(true);
}

// ---------- 結果 ----------
const keyOf = (c: Candidate) => `${c.region.provider}:${c.region.id}`;
const cityOf = (c: Candidate) => c.region.city;
const countryOf = (c: Candidate) => COUNTRY_JA[c.region.iso3] ?? c.region.iso3;
const provBadge = (c: Candidate) => `<span class="prov ${c.region.provider}">${PROVIDER_LABEL[c.region.provider]}</span>`;

function option(c: Candidate, kind: "now" | "best") {
  return `<div class="opt ${kind}">
    <span class="opt-label">${kind === "now" ? "いちばん近い" : "おすすめ"}</span>
    <b class="opt-city">${esc(cityOf(c))}</b>
    <span class="opt-region">${provBadge(c)}${esc(c.region.id)}</span>
    <span class="opt-metrics"><span><i style="background:${colorOf(c.carbon.g)}"></i>${fmt(c.carbon.g)} g/kWh</span><span>遅延 ${c.rttMs} ms</span></span>
  </div>`;
}

/**
 * 条件を満たすリージョンの CO2 のヒストグラム（50 g ごと）。いちばん近いところとおすすめの位置に線を引く
 * 色は CO2 の帯（凡例と同じ）。棒にマウスを乗せると件数
 */
function histogram(ranked: Candidate[], near: Candidate | null, best: Candidate | null): string {
  if (!ranked.length) return "";
  // 幅の狭い画面では描く幅を狭くして、文字が小さくなりすぎないように
  const W = window.innerWidth < 600 ? 380 : 600,
    H = window.innerWidth < 600 ? 170 : 150,
    L = 28,
    R = 10,
    T = 26,
    B = 30;
  const step = 50;
  const top = Math.max(400, Math.ceil(Math.max(...ranked.map((c) => c.carbon.g)) / 100) * 100);
  const bins = Array.from({ length: top / step }, () => 0);
  for (const c of ranked) bins[Math.min(bins.length - 1, Math.floor(c.carbon.g / step))]++;
  const maxN = Math.max(...bins);
  const x = (g: number) => L + (g / top) * (W - L - R);
  const y = (n: number) => T + (1 - n / maxN) * (H - T - B);
  const bw = x(step) - x(0);
  const bars = bins
    .map((n, i) =>
      n
        ? `<rect x="${(x(i * step) + 1).toFixed(1)}" y="${y(n).toFixed(1)}" width="${(bw - 2).toFixed(1)}" height="${(H - B - y(n)).toFixed(1)}" rx="3" fill="${colorOf(i * step + step / 2)}"><title>${i * step}〜${(i + 1) * step} g/kWh：${n} 件</title></rect>`
        : "",
    )
    .join("");
  const ticks = Array.from({ length: top / 200 + 1 }, (_, i) => i * 200)
    .map((g) => `<line x1="${x(g)}" x2="${x(g)}" y1="${H - B}" y2="${H - B + 4}" class="h-axis"/><text x="${x(g)}" y="${H - B + 16}" class="h-tick">${g}</text>`)
    .join("");
  const yTicks = [0, maxN].map((n) => `<text x="${L - 6}" y="${y(n) + 4}" class="h-tick end">${n}</text>`).join("");
  const mark = (c: Candidate, label: string, cls: string, dy: number) =>
    `<line x1="${x(c.carbon.g)}" x2="${x(c.carbon.g)}" y1="${T - 6 + dy}" y2="${H - B}" class="h-mark ${cls}"/><text x="${x(c.carbon.g)}" y="${T - 10 + dy}" class="h-label ${cls}">${label} ${fmt(c.carbon.g)} g</text>`;
  const marks = [best ? mark(best, "おすすめ", "best", 0) : "", near && near !== best ? mark(near, "いちばん近い", "near", near.carbon.g - (best?.carbon.g ?? 0) < top * 0.25 ? 14 : 0) : ""].join("");
  return `<figure class="hist">
    <figcaption>条件を満たす ${ranked.length} 件の CO2（電力1kWhあたり、g）</figcaption>
    <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="条件を満たすリージョンの CO2 の分布">
      <line x1="${L}" x2="${W - R}" y1="${H - B}" y2="${H - B}" class="h-axis"/>${bars}${ticks}${yTicks}${marks}
    </svg>
  </figure>`;
}

function update(fit = false) {
  resetAi();
  const rec = recommend(state);
  const best = rec.ranked[0];
  const near = rec.nearest;
  const box = $("result");

  // ---- 結果のカード ----
  const where = `<p class="r-where"><b>${esc(state.placeName)}</b>から使う ・ ${esc(REQ_VIEW[state.requirement].name)}</p>`;
  const excluded = rec.excluded.latency ? `<p class="muted small">遅延の条件で ${rec.excluded.latency} 件を除きました</p>` : "";
  if (!best || !near) {
    box.innerHTML = `${where}<p class="r-none">条件を満たすリージョンがありません。使い方をゆるめるか、置ける国を「どこでもよい」にしてください。</p>${excluded}`;
  } else if (best === near || !rec.savings || rec.savings.ratio < 0.005) {
    box.innerHTML = `${where}<div class="compare one">${option(best, "best")}</div>
      <p class="r-msg">いちばん近いリージョンが、条件の中で CO2 もいちばん少ないので、そのまま使うのがおすすめです。</p>${histogram(rec.ranked, near, best)}${excluded}${aiBlock()}`;
  } else {
    const save = rec.savings;
    box.innerHTML = `${where}
      <div class="compare">${option(near, "now")}<div class="arrow" aria-hidden="true">→</div>${option(best, "best")}</div>
      <div class="saving">
        <div class="saving-big"><b>−${Math.round(save.ratio * 100)}%</b><span>電力の CO2</span></div>
        ${histogram(rec.ranked, near, best)}
      </div>
      <p class="r-example">平均 100W のサーバー1台なら、1年で <b>${fmt(yearKg(near.carbon.g))} kg → ${fmt(yearKg(best.carbon.g))} kg</b>（${fmt(yearKg(near.carbon.g) - yearKg(best.carbon.g))} kg 減）。そのかわり遅延の目安は <b>${near.rttMs} → ${best.rttMs} ms</b>（${save.extraMs >= 0 ? "+" : ""}${save.extraMs} ms）。</p>
      ${excluded}${aiBlock()}`;
  }
  bindAi();

  // ---- 一覧 ----
  const rows = showAll ? rec.ranked : rec.ranked.slice(0, 10);
  const maxG = Math.max(1, ...rec.ranked.map((c) => c.carbon.g));
  $("count").textContent = `${rec.ranked.length} 件`;
  $("list").innerHTML = rows
    .map((c, i) => {
      const tags = [c === best ? `<span class="tag best">おすすめ</span>` : "", c === near ? `<span class="tag">いちばん近い</span>` : ""].join("");
      const off = c.carbon.official ? `<span class="official" title="Google Cloud が公開している値">公式 ${fmt(c.carbon.official.g)} g（${c.carbon.official.year}）</span>` : "";
      return `<li class="row ${c === best ? "is-best" : ""}" data-key="${keyOf(c)}" tabindex="0">
        <span class="rank">${i + 1}</span>
        <div class="row-main">
          <div class="row-title"><b>${esc(cityOf(c))}</b><span class="muted">${esc(countryOf(c))}</span>${tags}</div>
          <div class="row-sub">${provBadge(c)}<span class="rid">${esc(c.region.id)}</span>${off}</div>
        </div>
        <div class="row-co2">
          <div class="bar small-bar"><i style="width:${(c.carbon.g / maxG) * 100}%;background:${colorOf(c.carbon.g)}"></i></div>
          <span><b>${fmt(c.carbon.g)}</b> g/kWh</span>
        </div>
        <span class="row-rtt">${c.rttMs} ms</span>
      </li>`;
    })
    .join("");
  const more = $<HTMLButtonElement>("more");
  more.hidden = rec.ranked.length <= 10;
  more.textContent = showAll ? "上位10件だけにする" : `残り ${rec.ranked.length - 10} 件も見る`;
  $("list")
    .querySelectorAll<HTMLElement>(".row")
    .forEach((li) => {
      const go = () => focusRegion(li.dataset.key!);
      li.addEventListener("click", go);
      li.addEventListener("keydown", (e) => e.key === "Enter" && go());
    });

  // ---- 地図 ----
  layer.clearLayers();
  markers.clear();
  const ok = new Map(rec.ranked.map((c) => [keyOf(c), c]));
  const seen = new Set<string>();
  for (const r of REGIONS.filter((r) => r.public !== false && state.providers.includes(r.provider))) {
    const key = `${r.provider}:${r.id}`;
    const c = ok.get(key);
    const at = `${r.lat},${r.lon}`;
    if (seen.has(at) && !c) continue;
    seen.add(at);
    const m = L.circleMarker([r.lat, r.lon], {
      radius: c ? 7 : 4,
      color: "#fff",
      weight: 1,
      fillColor: c ? colorOf(c.carbon.g) : "#9aa3a0",
      fillOpacity: c ? 0.95 : 0.35,
    })
      .bindTooltip(`<b>${esc(r.city)}</b><br>${PROVIDER_LABEL[r.provider]} ${esc(r.id)}${c ? `<br>${fmt(c.carbon.g)} g/kWh・${c.rttMs} ms` : "<br>条件の外"}`)
      .addTo(layer);
    markers.set(key, m);
  }
  L.circleMarker([state.lat, state.lon], { radius: 8, color: "#1f5fbf", weight: 3, fillColor: "#fff", fillOpacity: 1 })
    .bindTooltip(esc(state.placeName), { permanent: true, direction: "top", className: "me-tip" })
    .addTo(layer);
  if (best) {
    L.polyline(
      [
        [state.lat, state.lon],
        [best.region.lat, best.region.lon],
      ],
      { color: "#1a7f4b", weight: 3, dashArray: "6 6" },
    ).addTo(layer);
    L.circleMarker([best.region.lat, best.region.lon], { radius: 13, color: "#1a7f4b", weight: 3, fill: false }).addTo(layer);
  }
  // 場所を変えたときは、自分・いちばん近い・おすすめが入るように地図を動かす
  if (fit) {
    const pts: L.LatLngExpression[] = [[state.lat, state.lon]];
    if (best) pts.push([best.region.lat, best.region.lon]);
    if (near) pts.push([near.region.lat, near.region.lon]);
    // 下は凡例の分だけ広くあける
    map.fitBounds(L.latLngBounds(pts), { paddingTopLeft: [40, 50], paddingBottomRight: [40, 80], maxZoom: 5 });
  }
}

$("more").addEventListener("click", () => {
  showAll = !showAll;
  update();
});

/** 一覧のリージョンを押したら、地図でそこへ */
function focusRegion(key: string) {
  const m = markers.get(key);
  if (!m) return;
  map.flyTo(m.getLatLng(), Math.max(map.getZoom(), 4), { duration: 0.8 });
  m.openTooltip();
  document.querySelectorAll(".row").forEach((r) => r.classList.toggle("focused", (r as HTMLElement).dataset.key === key));
  if (window.innerWidth < 900) $("map").scrollIntoView({ behavior: "smooth", block: "center" });
}

// ---------- AI の説明（結果のカードの中） ----------
let aiHtml = "";
let aiBusy = false;
function resetAi() {
  aiHtml = "";
  aiBusy = false;
}
function aiBlock() {
  return `<div class="ai">${aiHtml || `<button type="button" id="ai-btn" class="ai-btn" ${aiBusy ? "disabled" : ""}>${PICTO.spark}AI に理由と注意点を聞く</button>`}</div>`;
}
function bindAi() {
  document.getElementById("ai-btn")?.addEventListener("click", askAi);
}
async function askAi() {
  const btn = $<HTMLButtonElement>("ai-btn");
  btn.disabled = true;
  aiBusy = true;
  btn.textContent = "AI が説明を書いています…";
  const query = { ...state };
  try {
    const res = await fetch("/api/explain", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(query) });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
    const check = data.unmatchedNumbers?.length
      ? `<p class="check warn">⚠ 根拠のデータにない数字があります：${data.unmatchedNumbers.map(esc).join("、")}</p>`
      : `<p class="check ok">✓ 説明の数字は、すべて一覧の値と一致</p>`;
    aiHtml = data.text
      ? `<h3>AI による説明</h3>` +
        data.text
          .split(/\n+/)
          .filter(Boolean)
          .map((p: string) => `<p>${esc(p)}</p>`)
          .join("") +
        check
      : `<p class="muted">説明する提案がありません。</p>`;
  } catch (err) {
    aiHtml = `<p class="check warn">${esc((err as Error).message)}</p><button type="button" id="ai-btn" class="ai-btn">もう一度試す</button>`;
  }
  aiBusy = false;
  // 待っているあいだに条件を変えていたら、説明は出さない
  if (JSON.stringify(query) !== JSON.stringify(state)) return resetAi();
  const ai = document.querySelector(".result .ai");
  if (ai) ai.innerHTML = aiHtml;
  bindAi();
}

$("geo").insertAdjacentHTML("afterbegin", PICTO.pin);
mountAttribution($("attribution"), sources);
renderReqs();
renderProviders();
setPlace(state.placeName, state.lat, state.lon);
