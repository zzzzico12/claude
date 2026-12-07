// 山が見える場所マップ：山を選ぶと、その山頂が見える場所を地図に塗る（計算は lib/viewshed.ts）
import L from "leaflet";
import { azDist, elevAngle, groundAt, type Dem, type Peak } from "../lib/panorama.js";
import { viewshed, visibleAt, type Viewshed } from "../lib/viewshed.js";

const $ = (id: string) => document.getElementById(id) as HTMLElement;
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const DIRS = ["北", "北北東", "北東", "東北東", "東", "東南東", "南東", "南南東", "南", "南南西", "南西", "西南西", "西", "西北西", "北西", "北北西"];
const dirJa = (az: number) => DIRS[Math.round(az / 22.5) % 16];

/** すぐ選べる山（Wikidata の番号） */
const QUICK = [
  ["富士山", "Q39231"],
  ["筑波山", "Q1754619"],
  ["浅間山", "Q242730"],
  ["男体山", "Q1964765"],
  ["赤岳（八ヶ岳）", "Q3915982"],
  ["北岳", "Q961873"],
  ["槍ヶ岳", "Q2592686"],
  ["大山（丹沢）", "Q386518"],
  ["雲取山", "Q1781878"],
] as const;

const PEAK_SVG = `<svg viewBox="0 0 28 24"><path d="M2 22 L14 3 L26 22 Z" fill="#2e8b57" stroke="#fff" stroke-width="2" stroke-linejoin="round"/><path d="M14 3 L10.5 8.5 L14 7.5 L17.5 8.5 Z" fill="#fff"/></svg>`;
const DOT_SVG = `<svg viewBox="0 0 20 20"><circle cx="10" cy="10" r="6.5" fill="#fff" stroke="#1d6b40" stroke-width="3"/></svg>`;

export function initSeen(dem: Dem, peaks: Peak[], openPlace: (lat: number, lon: number, name: string) => void) {
  const named = peaks.filter((p) => p.wd).sort((a, b) => b.ele - a.ele);
  const label = (p: Peak) => `${p.name}（${p.ele.toLocaleString()} m）`;
  $("seen-list").innerHTML = named.map((p) => `<option value="${esc(label(p))}"></option>`).join("");
  const quick: [string, Peak][] = [];
  for (const [n, wd] of QUICK) {
    const p = named.find((x) => x.wd === wd);
    if (p) quick.push([n, p]);
  }
  $("seen-presets").innerHTML = quick.map(([n, p]) => `<button type="button" data-wd="${p.wd}">${esc(n)}</button>`).join("");

  let map: L.Map | null = null;
  let overlay: L.ImageOverlay | null = null;
  let peakMarker: L.Marker | null = null;
  let probe: L.Marker | null = null;
  let current: { peak: Peak; v: Viewshed } | null = null;

  function ensureMap() {
    if (map) return map;
    map = L.map("seen-map", { zoomControl: true }).setView([35.6, 139.0], 8);
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 15, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' }).addTo(map);
    L.rectangle(
      [
        [dem.lat0, dem.lon0],
        [dem.lat1, dem.lon1],
      ],
      { color: "#2e8b57", weight: 1.5, fill: false, dashArray: "5 5", interactive: false },
    ).addTo(map);
    const legend = new L.Control({ position: "bottomleft" });
    legend.onAdd = () => {
      const d = L.DomUtil.create("div", "seen-legend");
      d.innerHTML = `<span><i class="sw"></i>山が見える</span><span><i class="box"></i>計算できる範囲</span>`;
      return d;
    };
    legend.addTo(map);
    map.on("click", (e: L.LeafletMouseEvent) => showPoint(e.latlng.lat, e.latlng.lng));
    return map;
  }

  /** 見える場所を画像にする。Leaflet の地図はメルカトル図法なので、行ごとに緯度を合わせて縦にのばす */
  function toImage(v: Viewshed): string {
    const W = v.cols,
      H = v.rows;
    const c = document.createElement("canvas");
    c.width = W;
    c.height = H;
    const g = c.getContext("2d")!;
    const img = g.createImageData(W, H);
    const merc = (lat: number) => Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360));
    const m1 = merc(dem.lat1),
      m0 = merc(dem.lat0);
    for (let oy = 0; oy < H; oy++) {
      const m = m1 + ((oy + 0.5) / H) * (m0 - m1);
      const lat = (2 * Math.atan(Math.exp(m)) - Math.PI / 2) * (180 / Math.PI);
      const sy = Math.min(H - 1, Math.max(0, Math.floor((dem.lat1 - lat) / dem.step)));
      for (let x = 0; x < W; x++) {
        // 海（標高 0 m 以下）は塗らない
        if (!v.vis[sy * W + x] || dem.h[sy * W + x] <= 0) continue;
        const o = (oy * W + x) * 4;
        img.data[o] = 255;
        img.data[o + 1] = 128;
        img.data[o + 2] = 30;
        img.data[o + 3] = 120;
      }
    }
    g.putImageData(img, 0, 0);
    return c.toDataURL("image/png");
  }

  function choose(p: Peak) {
    const m = ensureMap();
    m.setView([p.lat, p.lon], Math.min(m.getZoom(), 8));
    ($("seen-peak") as HTMLInputElement).value = label(p);
    document.querySelectorAll<HTMLButtonElement>("#seen-presets button").forEach((b) => b.classList.toggle("on", b.dataset.wd === p.wd));
    $("seen-note").innerHTML = `<span class="muted">計算しています…</span>`;
    // 文字を先に出してから計算する（1 秒ほど画面が止まるので）
    setTimeout(() => {
      const v = viewshed(dem, p);
      current = { peak: p, v };
      overlay?.remove();
      overlay = L.imageOverlay(
        toImage(v),
        [
          [dem.lat0, dem.lon0],
          [dem.lat1, dem.lon1],
        ],
        { interactive: false, className: "seen-img" },
      ).addTo(m);
      peakMarker?.remove();
      peakMarker = L.marker([p.lat, p.lon], { icon: L.divIcon({ className: "mk", html: PEAK_SVG, iconSize: [28, 24], iconAnchor: [14, 22] }), zIndexOffset: 800 })
        .bindTooltip(label(p), { direction: "top", offset: [0, -20] })
        .addTo(m);
      const far = v.farthest;
      const farTxt = far ? `いちばん遠いのは ${Math.round(far.dist / 1000)} km 先（${dirJa(azDist(p.lat, p.lon, far.lat, far.lon).az)}）` : "";
      $("seen-note").innerHTML = `<b>${esc(p.name)}</b>（頂上付近）が見えるのは、計算できる範囲の陸の <b>${((v.visible / v.total) * 100).toFixed(1)}%</b>。${farTxt}<span class="muted">（計算 ${(v.ms / 1000).toFixed(1)} 秒。範囲の外でも見える場所はあります）</span>`;
      const u = new URL(location.href);
      u.searchParams.set("tab", "seen");
      if (p.wd) u.searchParams.set("peak", p.wd);
      history.replaceState(null, "", u);
      if (probe) {
        const ll = probe.getLatLng();
        showPoint(ll.lat, ll.lng);
      }
    }, 30);
  }

  function showPoint(lat: number, lon: number) {
    if (!current || !map) return;
    const { peak, v } = current;
    probe?.remove();
    probe = L.marker([lat, lon], { icon: L.divIcon({ className: "mk", html: DOT_SVG, iconSize: [20, 20], iconAnchor: [10, 10] }) }).addTo(map);
    const ok = visibleAt(dem, v, lat, lon);
    if (ok == null) {
      $("seen-info").innerHTML = `<p class="warn small">そこは標高データの範囲（点線の四角）の外です。</p>`;
      return;
    }
    const { az, dist } = azDist(lat, lon, peak.lat, peak.lon);
    const g = Math.max(0, groundAt(dem, lat, lon));
    const ang = elevAngle(v.summit, g + 1.6, dist);
    $("seen-info").innerHTML = `<div class="peak"><b class="${ok ? "yes" : "no"}">${ok ? "山が見える" : "地形に隠れて見えない"}</b>
      <span>${esc(peak.name)}は <b>${dirJa(az)}</b>（方位 ${az.toFixed(1)}°）・<b>${(dist / 1000).toFixed(1)} km</b> 先${ok ? `・見上げる角度 ${ang.toFixed(2)}°` : ""}</span>
      <span class="muted">ここの標高 ${Math.round(g).toLocaleString()} m</span>
      <button type="button" class="btn small" id="seen-open">ここからの山並みを見る</button></div>`;
    $("seen-open").addEventListener("click", () => openPlace(lat, lon, "見える場所マップで選んだ場所"));
  }

  $("seen-presets").addEventListener("click", (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>("button");
    const p = b && named.find((x) => x.wd === b.dataset.wd);
    if (p) choose(p);
  });
  $("seen-peak").addEventListener("change", (e) => {
    const val = (e.target as HTMLInputElement).value.trim();
    const p = named.find((x) => label(x) === val) ?? named.find((x) => x.name === val) ?? peaks.find((x) => x.name === val);
    if (p) choose(p);
    else $("seen-note").innerHTML = `<span class="warn">「${esc(val)}」という山は見つかりませんでした。一覧から選んでください</span>`;
  });

  return {
    /** タブを開いたとき（地図の大きさを合わせ、まだ何も選んでいなければ富士山） */
    show(wd?: string | null) {
      const m = ensureMap();
      setTimeout(() => m.invalidateSize(), 0);
      if (!current) choose(named.find((p) => p.wd === (wd ?? "Q39231")) ?? named[0]);
    },
  };
}
