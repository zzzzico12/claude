// CesiumJS は静的ファイル（Workers など）の場所を、読み込む前に知っている必要がある
(window as unknown as { CESIUM_BASE_URL: string }).CESIUM_BASE_URL = "/cesium/";

import "cesium/Build/Cesium/Widgets/widgets.css";
import "./style.css";
import { mountAttribution } from "@advent/attribution";
import { hourIndex, legAt, localClock, people, placeName, sleighAt, slerp, timeline, type Leg, type RouteFile, type Run, type StopsFile, type WeatherFile } from "../lib/data.js";
import { sources } from "../lib/sources.js";
import { isSnow, weatherJa } from "../lib/weather.js";
import { SLEIGH } from "./sleigh.js";
import type { Greeting, GreetingsFile } from "../lib/greetings.js";

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
mountAttribution($("attribution"), sources, { lang: "ja" });

// 画面に降る雪（飾り）。粒ごとに大きさ・速さ・横に流れる量を変える
{
  const box = $("snowfall");
  box.innerHTML = Array.from({ length: 46 }, () => {
    const size = 3 + Math.random() * 6;
    return `<i style="left:${(Math.random() * 100).toFixed(1)}%;--s:${size.toFixed(1)}px;--d:${(9 + Math.random() * 12).toFixed(1)}s;--delay:-${(Math.random() * 20).toFixed(1)}s;--x:${(-40 + Math.random() * 80).toFixed(0)}px;opacity:${(0.4 + size / 14).toFixed(2)}"></i>`;
  }).join("");
}

type Method = "optimized" | "greedy" | "eastToWest";
const METHOD_JA: Record<Method, string> = { optimized: "最適化（OR-Tools）", greedy: "早く配れる順", eastToWest: "東から西へ" };

const kmText = (km: number) => (km >= 1e4 ? `${(km / 1e4).toFixed(km >= 1e5 ? 0 : 1)}万` : Math.round(km).toLocaleString("ja-JP"));
const comma = (n: number) => n.toLocaleString("ja-JP");

async function main() {
  const json = <T,>(url: string) => fetch(url).then((r) => (r.ok ? (r.json() as Promise<T>) : null)).catch(() => null);
  const [sf, rf, wf, gf] = await Promise.all([
    json<StopsFile>("/data/stops.json"),
    json<RouteFile>("/data/route.json"),
    json<WeatherFile>("/data/weather.json"),
    json<GreetingsFile>("/data/greetings.json"),
  ]);
  if (!sf || !rf) {
    $("here-place").textContent = "データを読み込めませんでした";
    return;
  }
  const stops = sf.stops;
  const year = sf.meta.year;
  const epochMs = Date.UTC(year, 11, 24);
  $("year").textContent = String(year);
  $("stops-total").textContent = `/ ${comma(stops.length)}`;
  const maxChildren = Math.max(...stops.map((s) => s.children));
  /** その町の国の言葉のメリークリスマス。AI が自信ありとしたものだけ出す（自信なしの言語は出さない） */
  const greetingOf = (i: number): (Greeting & { lang: string }) | null => {
    const lang = gf?.countries[stops[i].iso3];
    const g = lang ? gf!.languages[lang] : undefined;
    return lang && g && g.confident ? { ...g, lang } : null;
  };

  const { createGlobe, Cesium } = await import("@advent/globe");
  const viewer = await createGlobe($("globe"));
  const scene = viewer.scene;
  scene.globe.enableLighting = true;
  // Cesium は、近づくと（既定は 1 万 km より近いと）太陽の明暗を消す。夜の帯を見せたいので、どの高さでも明暗を出す
  scene.globe.lightingFadeOutDistance = 1;
  scene.globe.lightingFadeInDistance = 2;
  scene.globe.nightFadeOutDistance = 1;
  scene.globe.nightFadeInDistance = 2;
  // 夜側が真っ暗で陸地が見えないので、太陽の光を強めにし（Cesium の夜側は昼の 3 割の明るさ）、
  // 夜側をさらに暗くする地表の大気の表現を切る
  scene.light = new Cesium.SunLight({ intensity: 2.2 });
  scene.globe.showGroundAtmosphere = false;
  viewer.clock.shouldAnimate = false;
  type Cart = InstanceType<typeof Cesium.Cartesian3>;
  const at = (lat: number, lon: number, h = 0) => Cesium.Cartesian3.fromDegrees(lon, lat, h);

  // ---- 町の明かり：まだの町は小さく青白く、配った町は暖かい色で明るく灯る ----
  const COL = {
    pending: Cesium.Color.fromCssColorString("#bcd0ff").withAlpha(0.55),
    done: Cesium.Color.fromCssColorString("#ffd166"),
    doneGlow: Cesium.Color.fromCssColorString("#ffb703").withAlpha(0.35),
    late: Cesium.Color.fromCssColorString("#ff4d4d"),
    skip: Cesium.Color.fromCssColorString("#8a8f9e").withAlpha(0.5),
  };
  const size = (c: number) => 2.5 + Math.sqrt(c / maxChildren) * 9;
  const points = scene.primitives.add(new Cesium.PointPrimitiveCollection());
  const pts = stops.map((s) => points.add({ position: at(s.lat, s.lon), pixelSize: size(s.children), color: COL.pending }));
  const setStop = (i: number, state: "pending" | "done" | "late" | "skip") => {
    const p = pts[i];
    const sz = size(stops[i].children);
    p.color = COL[state];
    p.pixelSize = state === "done" ? sz + 2 : sz;
    p.outlineColor = state === "done" ? COL.doneGlow : Cesium.Color.TRANSPARENT;
    p.outlineWidth = state === "done" ? 4 : 0;
  };

  // ---- 配った瞬間に広がる光の輪（使い回す） ----
  const bursts = scene.primitives.add(new Cesium.PointPrimitiveCollection());
  const pool = Array.from({ length: 48 }, () => ({ p: bursts.add({ position: Cesium.Cartesian3.ZERO, show: false, color: Cesium.Color.WHITE }), born: -1e9, big: 1 }));
  let poolNext = 0;
  const burst = (i: number) => {
    const b = pool[poolNext];
    poolNext = (poolNext + 1) % pool.length;
    b.p.position = at(stops[i].lat, stops[i].lon, 10_000);
    b.born = performance.now();
    b.big = 0.6 + Math.sqrt(stops[i].children / maxChildren) * 1.6;
    b.p.show = true;
  };
  const animateBursts = (now: number) => {
    for (const b of pool) {
      if (!b.p.show) continue;
      const f = (now - b.born) / 900;
      if (f >= 1) {
        b.p.show = false;
        continue;
      }
      b.p.pixelSize = (6 + 46 * f) * b.big;
      b.p.color = Cesium.Color.fromCssColorString("#fff3b0").withAlpha(0.9 * (1 - f) ** 1.5);
      b.p.outlineColor = Cesium.Color.fromCssColorString("#ffd166").withAlpha(0.6 * (1 - f));
      b.p.outlineWidth = 2;
    }
  };

  // ---- 配った町に、その国の言葉の「メリークリスマス」を浮かべる（使い回す） ----
  // Cesium の文字（Label）は 1 文字ずつ別々に描くので、アラビア文字のつながりや右から左の向き、
  // ヒンディー語の母音記号などが崩れる。ブラウザの canvas で画像にしてから貼る（言語ごとに 1 回だけ作る）
  const greetImages = new Map<string, HTMLCanvasElement>();
  const greetImage = (g: Greeting & { lang: string }) => {
    let c = greetImages.get(g.lang);
    if (c) return c;
    c = document.createElement("canvas");
    const ctx = c.getContext("2d")!;
    const big = `700 26px "Noto Sans", "Noto Sans JP", "Segoe UI", system-ui, sans-serif`;
    const small = `500 13px "Noto Sans JP", "Noto Sans", system-ui, sans-serif`;
    const sub = `${g.nameJa}${g.roman ? `・${g.roman}` : ""}`;
    ctx.font = big;
    const w1 = ctx.measureText(g.greeting).width;
    ctx.font = small;
    const w2 = ctx.measureText(sub).width;
    c.width = Math.ceil(Math.max(w1, w2) + 24);
    c.height = 58;
    ctx.textAlign = "center";
    ctx.lineJoin = "round";
    for (const [font, text, y, fill] of [
      [big, g.greeting, 30, "#fff3b0"],
      [small, sub, 50, "#cfd6e6"],
    ] as const) {
      ctx.font = font;
      ctx.direction = "inherit";
      ctx.lineWidth = 5;
      ctx.strokeStyle = "rgba(7,16,31,0.9)";
      ctx.strokeText(text, c.width / 2, y);
      ctx.fillStyle = fill;
      ctx.fillText(text, c.width / 2, y);
    }
    greetImages.set(g.lang, c);
    return c;
  };
  const greetColl = scene.primitives.add(new Cesium.BillboardCollection());
  const labelPool = Array.from({ length: 8 }, () => ({
    b: greetColl.add({ position: Cesium.Cartesian3.ZERO, show: false, image: SLEIGH.left, disableDepthTestDistance: Number.POSITIVE_INFINITY, verticalOrigin: Cesium.VerticalOrigin.BOTTOM }),
    born: -1e9,
    x: 0,
    y: 0,
  }));
  let labelNext = 0,
    lastLabelAt = -1e9,
    lastLabelLang = "";
  const greet = (i: number, now: number) => {
    const g = greetingOf(i);
    if (!g) return;
    // 町が続くときは間引く：前のあいさつから 0.35 秒たっていないか、同じ言語が 1.2 秒以内に続くときは出さない（子どもの多い町は出す）
    const big = stops[i].children > maxChildren * 0.15;
    if (!big && (now - lastLabelAt < 350 || (g.lang === lastLabelLang && now - lastLabelAt < 1200))) return;
    const pos = at(stops[i].lat, stops[i].lon, 20_000);
    // 画面の上で、まだ出ているあいさつと重なるなら出さない
    const w = Cesium.SceneTransforms.worldToWindowCoordinates(scene, pos);
    if (!w) return;
    const img = greetImage(g);
    for (const L of labelPool) if (L.b.show && Math.abs(L.x - w.x) < (img.width + 40) / 2 + 40 && Math.abs(L.y - w.y) < 60) return;
    lastLabelAt = now;
    lastLabelLang = g.lang;
    const L = labelPool[labelNext];
    labelNext = (labelNext + 1) % labelPool.length;
    L.b.position = pos;
    L.b.setImage(`greet-${g.lang}`, img);
    L.b.width = img.width;
    L.b.height = img.height;
    L.born = now;
    L.x = w.x;
    L.y = w.y;
    L.b.show = true;
  };
  const animateLabels = (now: number) => {
    for (const L of labelPool) {
      if (!L.b.show) continue;
      const f = (now - L.born) / 2200;
      if (f >= 1) {
        L.b.show = false;
        continue;
      }
      // ふわっと出て、上へ浮かびながら消える
      const a = Math.min(1, f * 6) * (1 - Math.max(0, (f - 0.6) / 0.4));
      L.b.pixelOffset = new Cesium.Cartesian2(0, -12 - 46 * f);
      L.b.color = Cesium.Color.WHITE.withAlpha(a);
    }
  };

  // ---- 雪の予報：いま雪が降っている町に、白い光をまたたかせる ----
  const snowColl = scene.primitives.add(new Cesium.PointPrimitiveCollection());
  const snowPts = stops.map((s) => snowColl.add({ position: at(s.lat, s.lon, 40_000), pixelSize: 5, color: Cesium.Color.WHITE, show: false }));
  let snowHour = -1;
  let snowing: number[] = [];
  const updateSnow = (T: number) => {
    const h = hourIndex(T);
    if (!wf || h === snowHour) return;
    snowHour = h;
    snowing = [];
    stops.forEach((_, i) => {
      const w = wf.stops[i];
      const on = isSnow(w.code[h], w.snow[h]);
      snowPts[i].show = on;
      if (on) snowing.push(i);
    });
    $("snow-count").textContent = comma(snowing.length);
  };
  const twinkle = (now: number) => {
    for (const i of snowing) {
      const a = 0.45 + 0.45 * Math.sin(now / 260 + i * 1.7);
      snowPts[i].color = Cesium.Color.WHITE.withAlpha(a);
      snowPts[i].pixelSize = 3 + 3 * a;
    }
  };

  // ---- 通った道：金色に光る線。回り方ごとに一度だけ作り、表示を切り替える ----
  // （線を消して作り直すと、Cesium は線といっしょに色（マテリアル）も破棄し、同じ色のほかの線で描けなくなる）
  const arc = (a: [number, number], b: [number, number], to = 1) => {
    const n = 12;
    const out: Cart[] = [];
    for (let k = 0; k <= n; k++) {
      const [la, lo] = slerp(a, b, (k / n) * to);
      out.push(at(la, lo, 30_000));
    }
    return out;
  };
  const glow = () => Cesium.Material.fromType("PolylineGlow", { color: Cesium.Color.fromCssColorString("#ffd166").withAlpha(0.75), glowPower: 0.25, taperPower: 1 });
  const legSets = new Map<Method, { coll: InstanceType<typeof Cesium.PolylineCollection>; lines: InstanceType<typeof Cesium.Polyline>[] }>();
  let legLines: InstanceType<typeof Cesium.Polyline>[] = [];
  const currentColl = scene.primitives.add(new Cesium.PolylineCollection());
  const current = currentColl.add({ positions: arc([90, 0], [89, 0]), width: 10, material: glow(), show: false });

  // ---- ソリ（トナカイ・サンタ・プレゼント） ----
  const sleigh = scene.primitives.add(new Cesium.BillboardCollection()).add({
    position: at(90, 0, 50_000),
    image: SLEIGH.left,
    width: SLEIGH.width * 0.62,
    height: SLEIGH.height * 0.62,
    disableDepthTestDistance: Number.POSITIVE_INFINITY,
  });
  let facing: "left" | "right" = "left";
  /** 進む向き（画面の上で左か右か）にソリを向ける */
  const faceSleigh = (pos: [number, number], ahead: [number, number]) => {
    const a = Cesium.SceneTransforms.worldToWindowCoordinates(scene, at(pos[0], pos[1], 50_000));
    const b = Cesium.SceneTransforms.worldToWindowCoordinates(scene, at(ahead[0], ahead[1], 50_000));
    if (!a || !b || Math.abs(b.x - a.x) < 0.5) return;
    const f = b.x > a.x ? "right" : "left";
    if (f !== facing) {
      facing = f;
      sleigh.image = SLEIGH[f];
    }
  };

  // ---- 回り方の切り替え ----
  let method: Method = "optimized";
  let run: Run = rf.optimized;
  let legs: Leg[] = [];
  let lateSet = new Set<number>();
  let skipSet = new Set<number>();
  let cumChildren: number[] = [];
  let cumKm: number[] = [];
  let tStart = 0,
    tEnd = 0;
  let lastLeg = -2;
  let T = 0;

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
      const mat = glow();
      set = { coll, lines: legs.map((l) => coll.add({ positions: arc(l.from, l.to), width: 5, material: mat, show: false })) };
      legSets.set(m, set);
    }
    set.coll.show = true;
    legLines = set.lines;
    tStart = Math.floor(run.depart - 30);
    tEnd = Math.ceil(run.back + 30);
    const seek = $<HTMLInputElement>("seek");
    seek.min = String(tStart);
    seek.max = String(tEnd);
    stops.forEach((_, i) => setStop(i, skipSet.has(i) ? "skip" : "pending"));
    lastLeg = -2;
    for (const b of document.querySelectorAll<HTMLElement>(".methods button")) b.setAttribute("aria-checked", String(b.dataset.method === m));
    const hours = (run.back - run.depart) / 60;
    $("method-note").innerHTML =
      `<b>${METHOD_JA[m]}</b>：総移動距離 ${kmText(run.km)} km・北極を出てから戻るまで ${hours.toFixed(1)} 時間・` +
      (run.late.length ? `<span class="bad">夜に間に合わなかった町 ${comma(run.late.length)}</span>` : `<span class="good">全部の町に夜のうちに配った</span>`) +
      (skipSet.size ? `・<span class="bad">回りきれずに落とした町 ${skipSet.size}</span>` : "") +
      `（ソリは時速 ${comma(rf!.speed)} km）`;
    hideFinale();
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

  // ---- 配達記録（新しい順に 40 件） ----
  function drawLog(doneUpTo: number) {
    const items: string[] = [];
    for (let j = doneUpTo; j >= 0 && items.length < 40; j--) {
      const l = legs[j];
      if (l.stop < 0) continue;
      const st = stops[l.stop];
      const c = localClock(st, l.deliver, year);
      const w = wf?.stops[st.id];
      const h = hourIndex(l.deliver);
      const wx = w ? `${weatherJa(w.code[h]).ja}${w.temp[h] != null ? ` ${w.temp[h]}℃` : ""}` : "";
      const snow = w && isSnow(w.code[h], w.snow[h]);
      items.push(
        `<li data-t="${l.deliver}" class="${lateSet.has(l.stop) ? "late" : ""}${j === doneUpTo ? " now" : ""}">` +
          `<span class="time">${c.day} ${c.time}</span>` +
          `<span class="place">${esc(placeName(st))}<small>${st.name && st.name !== st.country ? esc(st.country) : ""}</small></span>` +
          `<span class="kids">${people(st.children)}</span>` +
          `<span class="wx${snow ? " snow" : ""}">${esc(wx)}${lateSet.has(l.stop) ? `<b class="bad">間に合わない</b>` : ""}</span>` +
          (greetingOf(l.stop) ? `<span class="greet" lang="${greetingOf(l.stop)!.lang}">${esc(greetingOf(l.stop)!.greeting)}<small>${esc(greetingOf(l.stop)!.nameJa)}</small></span>` : "") +
          `</li>`,
      );
    }
    $("log").innerHTML = items.length ? items.join("") : `<li class="empty">まだどこにも配っていません。START を押すと、ソリが北極を出発します。</li>`;
  }
  $("log").addEventListener("click", (e) => {
    const li = (e.target as HTMLElement).closest<HTMLElement>("li[data-t]");
    if (li) seekTo(Number(li.dataset.t) - 0.5);
  });

  // ---- 時刻を進める ----
  let speed = 1200; // 何倍速か（1 秒で 20 分）
  let playing = false;
  let lastFrame = 0;
  const fmtUtc = (m: number) => {
    const d = new Date(epochMs + m * 60_000);
    return `${d.getUTCMonth() + 1}/${d.getUTCDate()} ${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`;
  };
  // カメラ：ソリのいる側が正面に来るように、地球をなめらかに回す。
  // 距離（ズーム）は見ている人が決めたものを覚えておき、次の町へ移っても変えない（ホイールやピンチで変えたら、その距離にする）
  let cam: [number, number] | null = null;
  const R_EARTH = 6_371_000;
  /** 地球の中心からカメラまでの距離。最初は地球全体が見えるくらい */
  let camDist = R_EARTH + (innerWidth <= 820 ? 30_000_000 : 21_000_000);
  /** 最後にこのコードが置いたカメラの距離（これと違っていたら、見ている人がズームした） */
  let lastSetDist = -1;
  /** 欄に隠れていない場所のまん中（画面の座標）。正面の地表（ソリのいる側）をそこに置く */
  let free = { cx: innerWidth / 2, cy: innerHeight / 2 };
  const measureFree = () => {
    const W = innerWidth;
    const r = (sel: string) => document.querySelector<HTMLElement>(sel)!.getBoundingClientRect();
    const top = r(".top"),
      player = r(".player"),
      side = r(".side");
    // パソコンは右の欄の左まで。スマホは右の欄が下にあるので、横は画面いっぱい
    const R = W > 820 ? side.left : W;
    free = { cx: R / 2, cy: (top.bottom + player.top) / 2 };
  };
  const ro = new ResizeObserver(() => measureFree());
  for (const sel of [".top", ".player", ".side"]) ro.observe(document.querySelector(sel)!);
  addEventListener("resize", () => {
    measureFree();
    update(false);
  });
  /** 緯度・経度を正面にして、覚えている距離でカメラを置き、正面の地表を空いた場所のまん中へずらす */
  const frameGlobe = (lat: number, lon: number) => {
    // 見ている人がズームしていたら、その距離を覚える
    const now = Cesium.Cartesian3.magnitude(viewer.camera.positionWC);
    if (lastSetDist > 0 && Math.abs(now - lastSetDist) > 50_000) camDist = Math.max(R_EARTH + 300_000, now);
    const fr = viewer.camera.frustum as InstanceType<typeof Cesium.PerspectiveFrustum>;
    const H = viewer.canvas.clientHeight,
      W = viewer.canvas.clientWidth;
    const f = H / 2 / Math.tan((fr.fovy ?? Math.PI / 3) / 2); // 焦点距離（画面の画素）
    const D = camDist;
    viewer.camera.setView({ destination: at(lat, lon, D - R_EARTH) });
    // ずらす量は、正面の地表（ソリのいる側）までの距離で決める（近づいても、ソリが空いた場所のまん中に来るように）
    viewer.camera.moveRight((-(free.cx - W / 2) * (D - R_EARTH)) / f);
    viewer.camera.moveUp(((free.cy - H / 2) * (D - R_EARTH)) / f);
    lastSetDist = Cesium.Cartesian3.magnitude(viewer.camera.positionWC);
  };

  function update(live: boolean, dt = 0) {
    viewer.clock.currentTime = Cesium.JulianDate.fromDate(new Date(epochMs + T * 60_000));
    const s = sleighAt(legs, T);
    sleigh.position = at(s.pos[0], s.pos[1], 50_000);
    // 配った町の明かりと、通った道
    const k = legAt(legs, T);
    const doneUpTo = k >= 0 && T >= legs[k].deliver ? k : k - 1; // 配り終えた最後の区間
    if (doneUpTo !== lastLeg) {
      const from = Math.min(lastLeg, doneUpTo),
        to = Math.max(lastLeg, doneUpTo);
      for (let j = Math.max(0, from + 1); j <= to; j++) {
        const l = legs[j];
        const done = j <= doneUpTo;
        legLines[j].show = done;
        if (l.stop < 0) continue;
        setStop(l.stop, done ? (lateSet.has(l.stop) ? "late" : "done") : skipSet.has(l.stop) ? "skip" : "pending");
        // 再生しているときに新しく配った町は、光の輪を広げる（シークで飛んだときは出さない）
        if (done && live && lastLeg >= -1 && j > lastLeg) {
          burst(l.stop);
          greet(l.stop, performance.now());
        }
      }
      if (lastLeg === -2) for (let j = 0; j < legs.length; j++) legLines[j].show = j <= doneUpTo;
      lastLeg = doneUpTo;
      drawLog(doneUpTo);
    }
    // いま飛んでいる区間の線と、ソリの向き
    const l = s.leg >= 0 ? legs[s.leg] : legs[0];
    if (s.state === "flying") {
      current.positions = arc(l.from, l.to, (T - l.t0) / Math.max(1e-9, l.t1 - l.t0));
      current.show = true;
      faceSleigh(s.pos, l.to);
    } else {
      current.show = false;
      const next = legs[Math.min(legs.length - 1, s.leg + 1)];
      if (next && s.state !== "home") faceSleigh(s.pos, next.to);
    }
    updateSnow(T);

    // 数字
    $("utc").textContent = fmtUtc(T);
    const ch = doneUpTo >= 0 ? cumChildren[doneUpTo] : 0;
    $("delivered").textContent = people(ch);
    $("delivered-pct").textContent = `${(Math.floor((ch / sf!.meta.children) * 1000) / 10).toFixed(1)}%`;
    $("stops-done").textContent = comma(Math.max(0, Math.min(run.order.length, doneUpTo + 1)));
    const km = k < 0 ? 0 : (k > 0 ? cumKm[k - 1] : 0) + legs[k].km * Math.min(1, Math.max(0, (T - legs[k].t0) / Math.max(1e-9, legs[k].t1 - legs[k].t0)));
    $("km").textContent = kmText(km);
    $("progress").style.width = `${(ch / sf!.meta.children) * 100}%`;

    // いまの場所
    const here = herePanel(s.state, s.leg);
    $("here-place").innerHTML = here.place;
    $("here-meta").innerHTML = here.meta;

    // カメラ
    if ($<HTMLInputElement>("follow").checked) {
      // ソリのいる場所を正面にする（拡大していても、ソリが画面の外に出ないように）。北極に近いときだけ少し手前にする
      const target: [number, number] = [Math.max(-75, Math.min(75, s.pos[0])), s.pos[1]];
      // 遅れずについていく（なめらかに遅れて追うと、20 分/秒ではソリが 1 秒に 1 万 km 進むので、拡大したときに画面の外へ出た）
      cam = target;
      frameGlobe(cam[0], cam[1]);
    }
    $<HTMLInputElement>("seek").value = String(T);

    // 北極に帰ったら、お祝いの画面
    if (live && s.state === "home") showFinale();
  }

  function herePanel(state: string, leg: number): { place: string; meta: string } {
    if (state === "pole") return { place: "北極で出発を待っています", meta: `${METHOD_JA[method]}の回り方で ${comma(run.order.length)} の町を回ります。START を押してください` };
    if (state === "home") return { place: "北極に帰りました", meta: `${people(cumChildren[legs.length - 1])}の子どもに配り終えました` };
    const l = legs[leg];
    if (l.stop < 0) return { place: "北極へ帰るところ", meta: "配り終えました。もうすぐ北極です" };
    const st = stops[l.stop];
    const t = state === "flying" ? l.t1 : T;
    const clock = localClock(st, t, year);
    const w = wf?.stops[st.id];
    const h = hourIndex(t);
    const wx = w ? weatherJa(w.code[h]) : null;
    const temp = w?.temp[h];
    const name = `${esc(placeName(st))}<span class="cty">${st.name && st.name !== st.country ? `（${esc(st.country)}）` : ""}</span>`;
    const verb = state === "flying" ? "へ向かっています" : T < l.deliver ? "で 22 時を待っています" : "に配りました";
    const late = lateSet.has(l.stop) ? `<span class="bad">夜に間に合わない</span>` : "";
    return {
      place: `${name}${verb}`,
      meta:
        `現地 ${clock.day} ${clock.time}` +
        (wx ? `・天気の予報 ${wx.ja}${temp != null ? ` ${temp}℃` : ""}` : "") +
        `・子ども ${people(st.children)}` +
        late +
        (greetingOf(l.stop) ? `<span class="here-greet" lang="${greetingOf(l.stop)!.lang}">${esc(greetingOf(l.stop)!.greeting)}<small>${esc(greetingOf(l.stop)!.nameJa)}でメリークリスマス</small></span>` : ""),
    };
  }

  // ---- お祝いの画面 ----
  let finaleShown = false;
  function showFinale() {
    if (finaleShown) return;
    finaleShown = true;
    setPlaying(false);
    const hours = (run.back - run.depart) / 60;
    const ok = run.order.length - run.late.length;
    $("finale-body").innerHTML =
      `<p class="fin-big">${people(cumChildren[legs.length - 1])}の子どもに</p>` +
      `<p>${comma(run.order.length)} の町を回り、${kmText(run.km)} km を ${hours.toFixed(1)} 時間で飛びました</p>` +
      (run.late.length
        ? `<p class="bad">でも ${comma(run.late.length)} の町には、夜のうちに間に合いませんでした（${METHOD_JA[method]}）</p>`
        : `<p class="good">どの町にも、現地の夜 22 時から朝 6 時のうちに届けました</p>`) +
      `<p class="fin-sub">${METHOD_JA[method]}・ソリは時速 ${comma(rf!.speed)} km・夜に届けた町 ${comma(ok)}</p>`;
    $("finale").hidden = false;
  }
  function hideFinale() {
    finaleShown = false;
    $("finale").hidden = true;
  }
  $("finale-again").addEventListener("click", () => {
    hideFinale();
    seekTo(tStart);
    setPlaying(true);
  });
  $("finale-other").addEventListener("click", () => {
    hideFinale();
    setMethod(method === "optimized" ? "eastToWest" : "optimized");
    setPlaying(true);
  });
  $("finale-close").addEventListener("click", hideFinale);

  function tick(now: number) {
    const dt = Math.min(0.1, (now - lastFrame) / 1000);
    lastFrame = now;
    if (playing) {
      T = Math.min(tEnd, T + (dt * speed) / 60);
      update(true, dt);
      if (T >= tEnd) setPlaying(false);
    }
    // ソリを少しはずませる・光の輪・雪のまたたき（止めているあいだも動かす）
    sleigh.pixelOffset = new Cesium.Cartesian2(0, Math.sin(now / 180) * 2.5);
    animateBursts(now);
    animateLabels(now);
    twinkle(now);
    requestAnimationFrame(tick);
  }
  function setPlaying(p: boolean) {
    playing = p;
    $("play").textContent = p ? "PAUSE" : T >= tEnd ? "REPLAY" : "START";
    if (p && T >= tEnd) {
      T = tStart;
      hideFinale();
    }
  }
  function seekTo(t: number) {
    T = Math.max(tStart, Math.min(tEnd, t));
    if (T < run.back) hideFinale();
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
  // 止めているあいだにズームしたら、その距離のまま、すぐソリのいる側に向け直す
  for (const ev of ["wheel", "pointerup", "touchend"]) $("globe").addEventListener(ev, () => !playing && requestAnimationFrame(() => update(false)), { passive: true });
  $("follow").addEventListener("change", () => {
    cam = null;
    update(false);
  });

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
    return `<tr><td>${METHOD_JA[m]}</td><td>${kmText(r.km)} km</td><td>${comma(stops.length - r.late.length - (r.dropped?.length ?? 0))} / ${comma(stops.length)}</td></tr>`;
  };
  $("eval-box").innerHTML =
    `<h3>回り方を比べる（時速 ${comma(rf.speed)} km）</h3><table class="cmp"><thead><tr><th>回り方</th><th>総移動距離</th><th>夜のうちに配れた町</th></tr></thead><tbody>` +
    (["optimized", "greedy", "eastToWest"] as Method[]).map(row).join("") +
    `</tbody></table>`;

  measureFree();
  const h = new URLSearchParams(location.hash.slice(1));
  const hm = h.get("m");
  T = Number(h.get("t")) || 0;
  setMethod(hm === "greedy" || hm === "eastToWest" ? hm : "optimized", !!h.get("t"));
  lastFrame = performance.now();
  requestAnimationFrame(tick);
  window.addEventListener("beforeunload", () => history.replaceState(null, "", `#m=${method}&t=${Math.floor(T)}`));
}

main();
