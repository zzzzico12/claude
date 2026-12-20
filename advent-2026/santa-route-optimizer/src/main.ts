// CesiumJS は静的ファイル（Workers など）の場所を、読み込む前に知っている必要がある
(window as unknown as { CESIUM_BASE_URL: string }).CESIUM_BASE_URL = "/cesium/";

import "cesium/Build/Cesium/Widgets/widgets.css";
import "./style.css";
import { mountAttribution } from "@advent/attribution";
import { hourIndex, legAt, localClock, placeName, sleighAt, slerp, timeline, type Leg, type RouteFile, type Run, type Stop, type StopsFile, type WeatherFile } from "../lib/data.js";
import { people, type CommentaryFile } from "../lib/commentary.js";
import { sources } from "../lib/sources.js";
import { weatherJa } from "../lib/weather.js";

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
mountAttribution($("attribution"), sources, { lang: "ja" });

type Method = "optimized" | "greedy" | "eastToWest";
const METHOD_JA: Record<Method, string> = { optimized: "最適化（OR-Tools）", greedy: "早く配れる順", eastToWest: "東から西へ" };

const kmText = (km: number) => (km >= 1e4 ? `${(km / 1e4).toFixed(km >= 1e5 ? 0 : 1)}万` : Math.round(km).toLocaleString("ja-JP"));

async function main() {
  const json = <T,>(url: string) => fetch(url).then((r) => (r.ok ? (r.json() as Promise<T>) : null)).catch(() => null);
  const [sf, rf, wf, cf] = await Promise.all([
    json<StopsFile>("/data/stops.json"),
    json<RouteFile>("/data/route.json"),
    json<WeatherFile>("/data/weather.json"),
    json<CommentaryFile>("/data/commentary.json"),
  ]);
  if (!sf || !rf) {
    $("here-place").textContent = "データを読み込めませんでした";
    return;
  }
  const stops = sf.stops;
  const year = sf.meta.year;
  const epochMs = Date.UTC(year, 11, 24);
  $("year").textContent = String(year);
  $("stops-total").textContent = `/ ${stops.length.toLocaleString("ja-JP")}`;
  const maxChildren = Math.max(...stops.map((s) => s.children));

  const { createGlobe, Cesium } = await import("@advent/globe");
  const viewer = await createGlobe($("globe"));
  viewer.scene.globe.enableLighting = true;
  // Cesium は、近づくと（既定は 1 万 km より近いと）太陽の明暗を消す。夜の帯を見せたいので、どの高さでも明暗を出す
  viewer.scene.globe.lightingFadeOutDistance = 1;
  viewer.scene.globe.lightingFadeInDistance = 2;
  viewer.scene.globe.nightFadeOutDistance = 1;
  viewer.scene.globe.nightFadeInDistance = 2;
  // 夜側が真っ暗で陸地が見えないので、太陽の光を強めにし（Cesium の夜側は昼の 3 割の明るさ）、
  // 夜側をさらに暗くする地表の大気の表現を切る
  viewer.scene.light = new Cesium.SunLight({ intensity: 2.2 });
  viewer.scene.globe.showGroundAtmosphere = false;
  viewer.clock.shouldAnimate = false;
  const scene = viewer.scene;

  // ---- 地点 ----
  const COL = {
    pending: Cesium.Color.fromCssColorString("#ffd166").withAlpha(0.85),
    done: Cesium.Color.fromCssColorString("#2ee59d"),
    late: Cesium.Color.fromCssColorString("#ff4d4d"),
    skip: Cesium.Color.fromCssColorString("#8a8f9e").withAlpha(0.6),
  };
  const points = scene.primitives.add(new Cesium.PointPrimitiveCollection());
  const pts = stops.map((s) =>
    points.add({
      position: Cesium.Cartesian3.fromDegrees(s.lon, s.lat, 0),
      pixelSize: 3 + Math.sqrt(s.children / maxChildren) * 11,
      color: COL.pending,
      outlineColor: Cesium.Color.BLACK.withAlpha(0.5),
      outlineWidth: 1,
    }),
  );

  // ---- 通った道（区間ごとの線を作っておき、通ったら出す）とソリ ----
  const lines = scene.primitives.add(new Cesium.PolylineCollection());
  const trailMat = Cesium.Material.fromType("Color", { color: Cesium.Color.fromCssColorString("#ff5a5f").withAlpha(0.85) });
  const arc = (a: [number, number], b: [number, number], to = 1) => {
    const n = 12;
    const out: InstanceType<typeof Cesium.Cartesian3>[] = [];
    for (let k = 0; k <= n; k++) {
      const [la, lo] = slerp(a, b, (k / n) * to);
      out.push(Cesium.Cartesian3.fromDegrees(lo, la, 30_000));
    }
    return out;
  };
  let legLines: InstanceType<typeof Cesium.Polyline>[] = [];
  // 回り方ごとの線のまとまり。切り替えのたびに線を消して作り直すと、Cesium は線といっしょに
  // 色（マテリアル）も破棄し、同じ色を使っているほかの線で描けなくなる（"This object was destroyed"）。
  // なので線は消さず、回り方ごとに一度だけ作って、表示を切り替える
  const legSets = new Map<string, { coll: InstanceType<typeof Cesium.PolylineCollection>; lines: InstanceType<typeof Cesium.Polyline>[] }>();
  const current = lines.add({ positions: arc([90, 0], [89, 0]), width: 2.5, material: trailMat, show: false });

  // ソリの印：絵文字ではなく、横から見たソリの形を線で描く（赤い車体と金色の滑り木、まわりにうすい光）
  const SLEIGH_SVG =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">` +
    `<circle cx="32" cy="32" r="30" fill="#ff5a5f" fill-opacity="0.22"/>` +
    `<circle cx="32" cy="32" r="19" fill="#ff5a5f" fill-opacity="0.18"/>` +
    `<path d="M15 26 L19 26 L22 34 L40 34 Q44 34 44 30 L44 22 L50 22 L50 32 Q50 40 42 40 L20 40 Z" fill="#ff5a5f" stroke="#fff" stroke-width="2" stroke-linejoin="round"/>` +
    `<path d="M12 46 L46 46 Q53 46 54 40" fill="none" stroke="#ffd166" stroke-width="3" stroke-linecap="round"/>` +
    `<path d="M22 40 L22 46 M42 40 L42 46" stroke="#ffd166" stroke-width="2.5" stroke-linecap="round"/>` +
    `</svg>`;
  const canvas = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(SLEIGH_SVG)}`;
  const sleigh = scene.primitives.add(new Cesium.BillboardCollection()).add({
    position: Cesium.Cartesian3.fromDegrees(0, 90, 50_000),
    image: canvas,
    width: 56,
    height: 56,
    disableDepthTestDistance: Number.POSITIVE_INFINITY,
  });

  // ---- 回り方の切り替え ----
  let method: Method = "optimized";
  let run: Run = rf.optimized;
  let legs: Leg[] = [];
  let lateSet = new Set<number>();
  let skipSet = new Set<number>();
  /** 区間 k までに配った子どもの数・飛んだ距離（累計） */
  let cumChildren: number[] = [];
  let cumKm: number[] = [];
  let tStart = 0,
    tEnd = 0;
  let lastLeg = -2;

  /** 回り方を切り替える。ふつうは北極を出るところからやり直す（keepTime はページを開いたときに、アドレスの時刻から始めるため） */
  function setMethod(m: Method, keepTime = false) {
    method = m;
    run = rf![m];
    legs = timeline(run, stops, rf!.speed);
    lateSet = new Set(run.late);
    skipSet = new Set(run.dropped ?? []);
    cumChildren = [];
    cumKm = [];
    let c = 0,
      k = 0;
    for (const l of legs) {
      if (l.stop >= 0) c += stops[l.stop].children;
      k += l.km;
      cumChildren.push(c);
      cumKm.push(k);
    }
    for (const set of legSets.values()) set.coll.show = false;
    let set = legSets.get(m);
    if (!set) {
      const coll = scene.primitives.add(new Cesium.PolylineCollection());
      const mat = Cesium.Material.fromType("Color", { color: Cesium.Color.fromCssColorString("#ff5a5f").withAlpha(0.85) });
      set = { coll, lines: legs.map((l) => coll.add({ positions: arc(l.from, l.to), width: 2, material: mat, show: false })) };
      legSets.set(m, set);
    }
    set.coll.show = true;
    legLines = set.lines;
    tStart = Math.floor(run.depart - 30);
    tEnd = Math.ceil(run.back + 30);
    const seek = $<HTMLInputElement>("seek");
    seek.min = String(tStart);
    seek.max = String(tEnd);
    stops.forEach((_, i) => {
      pts[i].color = skipSet.has(i) ? COL.skip : COL.pending;
    });
    lastLeg = -2;
    for (const b of document.querySelectorAll<HTMLElement>(".methods button")) b.setAttribute("aria-checked", String(b.dataset.method === m));
    const hours = (run.back - run.depart) / 60;
    $("method-note").innerHTML =
      `<b>${METHOD_JA[m]}</b>：総移動距離 ${kmText(run.km)} km・北極を出てから戻るまで ${hours.toFixed(1)} 時間・` +
      (run.late.length ? `<span class="bad">夜に間に合わなかった地点 ${run.late.length.toLocaleString("ja-JP")}</span>` : `<span class="good">全地点に夜のうちに配った</span>`) +
      (skipSet.size ? `・<span class="bad">回りきれずに落とした地点 ${skipSet.size}</span>` : "") +
      `（ソリは時速 ${rf!.speed.toLocaleString("ja-JP")} km）`;
    drawFeed();
    if (!keepTime) {
      setPlaying(false);
      T = tStart;
    }
    T = Math.max(tStart, Math.min(T, tEnd));
    update(false);
  }
  document.querySelector(".methods")!.addEventListener("click", (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>("button[data-method]");
    if (b) setMethod(b.dataset.method as Method);
  });

  // ---- 実況 ----
  const feedLines = cf?.lines ?? [];
  function drawFeed() {
    // 実況は最適化のルートで作ってある。ほかの回り方のときは出さない
    $("feed").innerHTML =
      method !== "optimized"
        ? `<li class="empty">実況は「最適化」のルートだけにあります。</li>`
        : feedLines.length
          ? feedLines.map((l, i) => `<li data-i="${i}" data-t="${l.t}" hidden><span class="when">${esc(l.when)}</span><span class="text">${esc(l.text)}</span></li>`).join("")
          : `<li class="empty">実況はまだありません。</li>`;
  }
  $("feed").addEventListener("click", (e) => {
    const li = (e.target as HTMLElement).closest<HTMLElement>("li[data-t]");
    if (li) seekTo(Number(li.dataset.t) - 1);
  });

  // ---- 時刻を進める ----
  let T = 0;
  let speed = 1200; // 1 秒で何分進めるか ×60（= 何倍速か）
  let playing = false;
  let lastFrame = 0;
  const fmtUtc = (m: number) => {
    const d = new Date(epochMs + m * 60_000);
    return `${d.getUTCMonth() + 1}/${d.getUTCDate()} ${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`;
  };

  function update(live: boolean) {
    viewer.clock.currentTime = Cesium.JulianDate.fromDate(new Date(epochMs + T * 60_000));
    const s = sleighAt(legs, T);
    sleigh.position = Cesium.Cartesian3.fromDegrees(s.pos[1], s.pos[0], 50_000);
    // 配った地点の色と、通った道
    const k = legAt(legs, T);
    const doneUpTo = k >= 0 && T >= legs[k].deliver ? k : k - 1; // 配り終えた最後の区間
    if (doneUpTo !== lastLeg) {
      const from = Math.min(lastLeg, doneUpTo),
        to = Math.max(lastLeg, doneUpTo);
      for (let j = Math.max(0, from + 1); j <= to; j++) {
        const l = legs[j];
        const done = j <= doneUpTo;
        legLines[j].show = done;
        if (l.stop >= 0) pts[l.stop].color = done ? (lateSet.has(l.stop) ? COL.late : COL.done) : skipSet.has(l.stop) ? COL.skip : COL.pending;
      }
      if (lastLeg === -2) for (let j = 0; j < legs.length; j++) legLines[j].show = j <= doneUpTo;
      lastLeg = doneUpTo;
    }
    // いま飛んでいる区間の線
    if (s.state === "flying") {
      const l = legs[s.leg];
      current.positions = arc(l.from, l.to, (T - l.t0) / Math.max(1e-9, l.t1 - l.t0));
      current.show = true;
    } else current.show = false;

    // 数字
    $("utc").textContent = fmtUtc(T);
    const ch = doneUpTo >= 0 ? cumChildren[doneUpTo] : 0;
    $("delivered").textContent = people(ch);
    $("delivered-pct").textContent = `${((ch / sf!.meta.children) * 100).toFixed(1)}%`;
    $("stops-done").textContent = String(Math.max(0, Math.min(run.order.length, doneUpTo + 1))).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
    const km = k < 0 ? 0 : (k > 0 ? cumKm[k - 1] : 0) + legs[k].km * Math.min(1, Math.max(0, (T - legs[k].t0) / Math.max(1e-9, legs[k].t1 - legs[k].t0)));
    $("km").textContent = kmText(km);

    // いまの場所
    const here = herePanel(s.state, s.leg);
    $("here-place").innerHTML = here.place;
    $("here-meta").innerHTML = here.meta;

    // 実況
    if (method === "optimized") {
      let last = -1;
      for (const li of $("feed").querySelectorAll<HTMLElement>("li[data-i]")) {
        const i = Number(li.dataset.i);
        const show = feedLines[i].t <= T;
        li.hidden = !show;
        if (show) last = i;
      }
      const cur = last >= 0 ? feedLines[last] : null;
      $("caption").innerHTML = cur && T - cur.t < 45 ? `<span class="when">${esc(cur.when)}</span>${esc(cur.text)}` : "";
      const box = $("feed").closest<HTMLElement>(".side-body")!;
      if (live && last >= 0) box.scrollTop = box.scrollHeight;
    } else $("caption").innerHTML = "";

    // カメラ：ソリを上から追う
    if ($<HTMLInputElement>("follow").checked && (live || !playing)) {
      viewer.camera.setView({ destination: Cesium.Cartesian3.fromDegrees(s.pos[1], Math.max(-60, Math.min(75, s.pos[0])) - 10, 14_000_000) });
    }
    $<HTMLInputElement>("seek").value = String(T);
  }

  function herePanel(state: string, leg: number): { place: string; meta: string } {
    if (state === "pole") return { place: "北極で出発を待っています", meta: `${METHOD_JA[method]}のルートで ${run.order.length.toLocaleString("ja-JP")} 地点を回ります` };
    if (state === "home") return { place: "北極に帰りました", meta: `${people(cumChildren[legs.length - 1])}の子どもに配り終えました` };
    const l = legs[leg];
    if (l.stop < 0) return { place: "北極へ帰るところ", meta: "" };
    const st = stops[l.stop];
    const at = state === "flying" ? l.t1 : T;
    const clock = localClock(st, at, year);
    const w = wf?.stops[st.id];
    const h = hourIndex(at);
    const wx = w ? weatherJa(w.code[h]) : null;
    const temp = w?.temp[h];
    const name = `${esc(placeName(st))}<span class="cty">${st.name && st.name !== st.country ? `（${esc(st.country)}）` : ""}</span>`;
    const verb = state === "flying" ? "へ向かっています" : T < l.deliver ? "で 22 時を待っています" : "で配りました";
    const late = lateSet.has(l.stop) ? `<span class="bad">夜に間に合わない</span>` : "";
    return {
      place: `${name}${verb}`,
      meta:
        `現地 ${clock.day} ${clock.time}` +
        (wx ? `・${wx.ja}${temp != null ? ` ${temp}℃` : ""}` : "") +
        `・子ども ${people(st.children)}` +
        late,
    };
  }

  function tick(now: number) {
    if (!playing) return;
    const dt = Math.min(0.1, (now - lastFrame) / 1000);
    lastFrame = now;
    T = Math.min(tEnd, T + (dt * speed) / 60);
    update(true);
    if (T >= tEnd) setPlaying(false);
    else requestAnimationFrame(tick);
  }
  function setPlaying(p: boolean) {
    playing = p;
    $("play").textContent = p ? "PAUSE" : T >= tEnd ? "REPLAY" : "START";
    if (p) {
      if (T >= tEnd) T = tStart;
      lastFrame = performance.now();
      requestAnimationFrame(tick);
    }
  }
  function seekTo(t: number) {
    T = Math.max(tStart, Math.min(tEnd, t));
    update(false);
  }
  $("play").addEventListener("click", () => setPlaying(!playing));
  $<HTMLInputElement>("seek").addEventListener("input", (e) => seekTo(Number((e.target as HTMLInputElement).value)));
  document.querySelector(".speeds")!.addEventListener("click", (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>("button[data-speed]");
    if (!b) return;
    speed = Number(b.dataset.speed);
    for (const x of document.querySelectorAll<HTMLElement>(".speeds button")) x.setAttribute("aria-checked", String(x === b));
  });
  $("follow").addEventListener("change", () => update(false));

  // ---- タブ ----
  document.querySelector(".side-tabs")!.addEventListener("click", (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>("button[data-tab]");
    if (!b) return;
    for (const x of document.querySelectorAll<HTMLElement>(".side-tabs button")) x.setAttribute("aria-selected", String(x === b));
    for (const p of document.querySelectorAll<HTMLElement>("[data-tab-panel]")) p.hidden = p.dataset.tabPanel !== b.dataset.tab;
  });

  // ---- 比べた結果 ----
  const row = (m: Method) => {
    const r = rf![m];
    return `<tr><td>${METHOD_JA[m]}</td><td>${kmText(r.km)} km</td><td>${(stops.length - r.late.length - (r.dropped?.length ?? 0)).toLocaleString("ja-JP")} / ${stops.length.toLocaleString("ja-JP")}</td></tr>`;
  };
  $("eval-box").innerHTML =
    `<h3>回り方を比べる（時速 ${rf.speed.toLocaleString("ja-JP")} km）</h3><table class="cmp"><thead><tr><th>回り方</th><th>総移動距離</th><th>夜のうちに配れた地点</th></tr></thead><tbody>` +
    (["optimized", "greedy", "eastToWest"] as Method[]).map(row).join("") +
    `</tbody></table>`;

  const h = new URLSearchParams(location.hash.slice(1));
  const hm = h.get("m");
  T = Number(h.get("t")) || 0;
  setMethod(hm === "greedy" || hm === "eastToWest" ? hm : "optimized", !!h.get("t"));
  window.addEventListener("beforeunload", () => history.replaceState(null, "", `#m=${method}&t=${Math.floor(T)}`));
}

main();
