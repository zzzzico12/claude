import "./style.css";
import { mountAttribution } from "@advent/attribution";
import * as THREE from "three";
import { AU_KM, BODIES, bodyName, C_KM_S, CRAFT, type Craft } from "../lib/craft.js";
import { bigKm, duration } from "../lib/format.js";
import { PHOTOS, photoPage, photoUrl, type Photo } from "../lib/photos.js";
import { sources, sourcesEn } from "../lib/sources.js";
import { dist, Path, type Trajectories, type Vec } from "../lib/track.js";
import { fmt, lang, switchLang, t } from "./i18n.js";
import { SolarScene, toScene, type Marker, type Scale } from "./scene.js";

const $ = (id: string) => document.getElementById(id) as HTMLElement;
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const en = lang === "en";

document.documentElement.lang = lang;
document.title = t.title;
for (const [id, text] of [
  ["title", t.title],
  ["lead", t.lead],
  ["lang", t.switchTo],
  ["s-log", t.scaleLog],
  ["s-real", t.scaleReal],
  ["whole", t.whole],
  ["now", t.now],
  ["l-earth", t.fromEarth],
  ["l-radio", t.radio],
  ["l-guide", t.guideTitle],
  ["guide-note", t.guideNote],
  ["l-ask", t.askTitle],
  ["ask-go", t.askButton],
  ["ask-limit", t.askLimit],
  ["scale-note", t.scaleNote],
] as const)
  $(id).textContent = text;
$("lang").onclick = () => switchLang(en ? "ja" : "en");
($("question") as HTMLInputElement).placeholder = t.askPlaceholder;
$("s-prev").setAttribute("aria-label", t.prevPhoto);
$("s-next").setAttribute("aria-label", t.nextPhoto);
mountAttribution($("attribution"), en ? sourcesEn : sources, { lang });

const dateFmt = new Intl.DateTimeFormat(en ? "en-GB" : "ja-JP", { year: "numeric", month: en ? "short" : "numeric", day: "numeric", timeZone: "UTC" });

// ---------- データ ----------
const data = (await fetch("/data/trajectories.json").then((r) => r.json())) as Trajectories;
const craftPath = new Map(CRAFT.map((c) => [c.key, new Path(data.craft[c.key])]));
const bodyPath = new Map(BODIES.map((b) => [b.id, new Path(data.bodies[b.id])]));
const earth = bodyPath.get(399)!;
// 年表は、選んだ探査機の打ち上げの少し前から、データを取った日（今）まで。予報は使わない
const startOf = (c: Craft) => Date.parse(c.launch) - 30 * 86400_000;
let T0 = 0;
const T1 = Math.max(...[...craftPath.values()].map((p) => p.end));
const NOW = T1;

let now: { at: string; rows: { key: string; earthKm: number; lightSec: number }[] } | null = null;
fetch("/api/now")
  .then((r) => (r.ok ? r.json() : null))
  .then((j) => {
    now = j;
    renderNumbers();
  })
  .catch(() => {});

// ---------- 3D ----------
const scene = new SolarScene($("three"));
let scale: Scale = "log";
const params = new URLSearchParams(location.search);
// ?date=1979-03-05 で、その日から始める（共有用）
const dateParam = Date.parse(params.get("date") ?? "");
let playing = false;
let yearsPerSec = 2;
let selected: Craft = CRAFT.find((c) => c.key === params.get("craft")) ?? CRAFT[0];
T0 = startOf(selected);
let time = Number.isFinite(dateParam) ? Math.min(T1, Math.max(T0, dateParam)) : NOW;
/** 写真を選んだときに追いかけるもの（天体か探査機） */
let focusOn: { body: number } | { craft: string } | null = null;

const planetMarkers = new Map<number, Marker>();
const craftMarkers = new Map<string, Marker>();
let orbitLines: THREE.Line[] = [];
const trails = new Map<string, { line: THREE.Line; tip: THREE.Line; path: Path }>();

const vertex = (p: Path, i: number): Vec => [p.xyz[i * 3], p.xyz[i * 3 + 1], p.xyz[i * 3 + 2]];
/**
 * 画面の上の位置。点と点のあいだを、縮めたあとの座標で直線に補う（線と同じ補い方にして、点が線からずれないように）。
 * 太陽からの距離で縮める縮尺では、縮める前に補うと、太陽の近く（パーカーの近日点）で点が線から外れて見えた
 */
function sceneAt(p: Path, ms: number): THREE.Vector3 | null {
  if (ms < p.start) return null;
  ms = Math.min(ms, p.end);
  const i = Math.min(p.index(ms), p.time.length - 2);
  const u = Math.min(1, Math.max(0, (ms - p.time[i]) / (p.time[i + 1] - p.time[i])));
  return toScene(vertex(p, i), scale).lerp(toScene(vertex(p, i + 1), scale), u);
}

/** 縮尺を変えたら、線を引き直す */
function build() {
  for (const l of orbitLines) scene.scene.remove(l);
  for (const { line, tip } of trails.values()) scene.scene.remove(line, tip);
  orbitLines = [];
  trails.clear();
  for (const b of BODIES) {
    const p = bodyPath.get(b.id)!;
    const pts: THREE.Vector3[] = [];
    // 軌道は、データの範囲（1977 年から今日まで。外の惑星は1周しないので弧になる）
    for (let i = 0; i < p.time.length; i++) pts.push(toScene(vertex(p, i), scale));
    orbitLines.push(scene.line(pts, b.color, 0.22));
    if (!planetMarkers.has(b.id)) planetMarkers.set(b.id, scene.marker(b.name[lang], b.color, b.size, "planet"));
  }
  for (const c of CRAFT) {
    const p = craftPath.get(c.key)!;
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i < p.time.length; i++) pts.push(toScene(vertex(p, i), scale));
    const line = scene.line(pts, c.color, 0.9);
    // 最後の点から探査機までの短い線（点のあいだにいるときも、線が探査機まで届くように）
    const tip = scene.line([new THREE.Vector3(), new THREE.Vector3()], c.color, 0.9);
    trails.set(c.key, { line, tip, path: p });
    if (!craftMarkers.has(c.key)) craftMarkers.set(c.key, scene.marker(c.name[lang], c.color, 1.6, "craft"));
  }
  update();
}

function update() {
  for (const b of BODIES) {
    const v = sceneAt(bodyPath.get(b.id)!, time);
    const m = planetMarkers.get(b.id)!;
    m.sprite.visible = !!v;
    if (v) m.sprite.position.copy(v);
  }
  for (const c of CRAFT) {
    const { line, tip, path } = trails.get(c.key)!;
    const v = sceneAt(path, time);
    const m = craftMarkers.get(c.key)!;
    m.sprite.visible = !!v;
    m.label.element.classList.toggle("on", c === selected);
    const opacity = c === selected ? 0.95 : 0.4;
    (line.material as THREE.LineBasicMaterial).opacity = opacity;
    (tip.material as THREE.LineBasicMaterial).opacity = opacity;
    // 旅の跡は、打ち上げから今の時刻まで
    if (!v) {
      line.geometry.setDrawRange(0, 0);
      tip.visible = false;
      continue;
    }
    const i = path.index(Math.min(time, path.end));
    line.geometry.setDrawRange(0, i + 1);
    m.sprite.position.copy(v);
    const a = tip.geometry.getAttribute("position") as THREE.BufferAttribute;
    const last = toScene(vertex(path, i), scale);
    a.setXYZ(0, last.x, last.y, last.z);
    a.setXYZ(1, v.x, v.y, v.z);
    a.needsUpdate = true;
    tip.geometry.computeBoundingSphere();
    tip.visible = true;
  }
  if (focusOn) {
    const v = "body" in focusOn ? planetMarkers.get(focusOn.body)?.sprite.position : craftMarkers.get(focusOn.craft)?.sprite.position;
    if (v) scene.setFollow(v.clone());
  }
  updatePov();
  renderSlide();
  $("date").textContent = dateFmt.format(new Date(time));
  ($("time") as HTMLInputElement).value = String((time - T0) / (T1 - T0));
  renderNumbers();
}

// ---------- 数字（地球からの距離・電波の時間） ----------
function earthKmAt(c: Craft, ms: number): number | null {
  const p = craftPath.get(c.key)!;
  const v = p.at(Math.min(ms, p.end));
  const e = earth.at(ms);
  return v && e && ms >= p.start ? dist(v, e) * AU_KM : null;
}
function renderNumbers() {
  const live = Math.abs(time - NOW) < 2 * 86400_000 ? now?.rows.find((r) => r.key === selected.key) : undefined;
  let km: number | null = null;
  let lightSec: number | null = null;
  let note = "";
  if (time < craftPath.get(selected.key)!.start) note = t.notYet;
  else if (live) {
    km = live.earthKm;
    lightSec = live.lightSec;
    note = t.liveNote(now!.at.slice(0, 16).replace("T", " ") + " UTC");
  } else {
    km = earthKmAt(selected, time);
    lightSec = km == null ? null : km / C_KM_S;
    note = km == null ? t.noData : t.replayNote;
  }
  $("v-earth").textContent = km == null ? "—" : bigKm(km, lang);
  $("v-earth-sub").textContent = km == null ? "" : `${fmt(km / AU_KM, 1)} ${t.au}`;
  $("v-radio").textContent = lightSec == null ? "—" : duration(lightSec, lang);
  $("v-note").textContent = note;
}

// ---------- スライドショー（その探査機が撮った写真・打ち上げの写真。年表と連動） ----------
interface Slide {
  t: number;
  photo: Photo;
  /** 最接近の写真なら、その天体と距離（軌道から計算） */
  body?: number;
  km?: number;
}

function slidesFor(c: Craft): Slide[] {
  return PHOTOS.filter((p) => p.craft === c.key)
    .map((p): Slide | null => {
      if (p.date) return { t: Date.parse(p.date), photo: p };
      // 最接近の写真は、軌道から計算した最接近の時刻に置く（同じ天体に何度も近づいたときは最初の回）
      const m = data.milestones.find((x) => x.craft === c.key && x.body === p.body);
      return m ? { t: Date.parse(m.time), photo: p, body: m.body, km: m.km } : null;
    })
    .filter((s): s is Slide => !!s)
    .sort((a, b) => a.t - b.t);
}

let slides: Slide[] = [];
let shown = -2;
/** 年表の時刻までで、いちばん新しい写真。打ち上げ前は最初の写真（これから） */
const slideAt = (ms: number) => {
  let i = -1;
  for (let k = 0; k < slides.length; k++) if (slides[k].t <= ms + 60_000) i = k;
  return i;
};

function renderSlides() {
  slides = slidesFor(selected);
  // 写真がない探査機（はやぶさ2）は、スライドショーを出さない
  $("stage").classList.toggle("noshow", slides.length === 0);
  $("show").hidden = slides.length === 0;
  $("s-thumbs").innerHTML = slides
    .map((s, i) => `<li><button data-i="${i}" aria-label="${esc(dateFmt.format(new Date(s.t)))} ${esc(s.photo.title[lang])}"><img src="${photoUrl(s.photo.nasaId, "thumb")}" alt="" loading="lazy" /></button></li>`)
    .join("");
  $("s-thumbs")
    .querySelectorAll<HTMLButtonElement>("button")
    .forEach((b) => (b.onclick = () => goSlide(Number(b.dataset.i))));
  // 年表の目盛り：写真のある日
  $("ticks").innerHTML = slides
    .map((s, i) => `<button class="tick" data-i="${i}" style="left:${((s.t - T0) / (T1 - T0)) * 100}%;--c:${selected.color}" aria-label="${esc(s.photo.title[lang])}"></button>`)
    .join("");
  $("ticks")
    .querySelectorAll<HTMLButtonElement>("button")
    .forEach((b) => (b.onclick = () => goSlide(Number(b.dataset.i))));
  shown = -2;
  renderSlide();
}

const imgs = [$("s-img-a") as HTMLImageElement, $("s-img-b") as HTMLImageElement];
let front = 0;
for (const img of imgs)
  // 大きい写真が読めなければ、小さい写真で
  img.onerror = () => {
    const id = img.dataset.id!;
    if (!img.src.endsWith("~thumb.jpg")) img.src = photoUrl(id, "thumb");
  };

function renderSlide() {
  if (!slides.length) return;
  const i = slideAt(time);
  const k = Math.max(0, i);
  $("s-frame").classList.toggle("upcoming", i < 0);
  $("s-badge").textContent = i < 0 ? t.upcoming : `${k + 1} / ${slides.length}`;
  ($("s-prev") as HTMLButtonElement).disabled = i <= 0;
  ($("s-next") as HTMLButtonElement).disabled = i >= slides.length - 1;
  if (k === shown) return;
  shown = k;
  const s = slides[k];
  // 2枚の画像を重ねて、切り替えるときにふわっと入れ替える
  const next = imgs[1 - front];
  next.dataset.id = s.photo.nasaId;
  next.src = photoUrl(s.photo.nasaId, s.photo.size);
  next.onload = () => {
    next.classList.add("on");
    imgs[front].classList.remove("on");
    front = 1 - front;
  };
  $("s-when").textContent = dateFmt.format(new Date(s.t));
  $("s-title").textContent = s.photo.title[lang];
  $("s-sub").textContent = s.photo.launch ? t.launchedSlide : s.body ? t.flybySlide(bodyName(s.body)[lang], fmt(s.km!)) : "";
  $("s-credit").textContent = `${s.photo.credit} · ${s.photo.nasaId}`;
  const a = $("s-link") as HTMLAnchorElement;
  a.href = photoPage(s.photo.nasaId);
  a.textContent = t.viewPage;
  $("s-thumbs")
    .querySelectorAll("li")
    .forEach((li, j) => li.classList.toggle("on", j === k));
  $("ticks")
    .querySelectorAll(".tick")
    .forEach((b, j) => b.classList.toggle("on", j === k));
  const li = $("s-thumbs").children[k] as HTMLElement | undefined;
  const list = $("s-thumbs");
  if (li) list.scrollTo({ left: li.offsetLeft - list.clientWidth / 2 + li.clientWidth / 2, behavior: "smooth" });
}

/** 写真を選ぶ：その時刻に移り、近づいた天体（ほかは探査機）に寄る */
function goSlide(i: number) {
  const s = slides[i];
  if (!s) return;
  time = s.t;
  playing = false;
  hold = null;
  renderPlay();
  if (pov) $("pov").click();
  focusOn = s.body && s.body !== 10 ? { body: s.body } : { craft: selected.key };
  update();
  const v = "body" in focusOn ? planetMarkers.get(focusOn.body)!.sprite.position : craftMarkers.get(selected.key)!.sprite.position;
  // 半径（見やすい縮尺の単位）：最接近は天体のまわりを大きく、ほかは探査機のまわりを広めに
  scene.focus(v.clone(), scale === "log" ? (s.body ? 3 : 12) : s.body ? 0.5 : 3);
}
$("s-prev").onclick = () => goSlide(slideAt(time) - 1);
$("s-next").onclick = () => goSlide(slideAt(time) + 1);

// ---------- 解説（AI。探査機・言語ごとに1日1回作ったものを読む） ----------
const guides = new Map<string, Promise<Record<string, unknown>>>();
async function renderGuide() {
  const key = selected.key;
  $("guide").innerHTML = `<p class="muted">${t.guideLoading}</p>`;
  if (!guides.has(key))
    guides.set(
      key,
      fetch(`/api/guide?craft=${key}&lang=${lang}`).then(async (r) => {
        const j = await r.json();
        if (!r.ok) {
          guides.delete(key);
          throw new Error(j.error || t.error);
        }
        return j;
      }),
    );
  try {
    const g = await guides.get(key)!;
    if (selected.key !== key) return;
    const unmatched = (g.unmatchedNumbers as string[]) ?? [];
    $("guide").innerHTML =
      `<div class="g-cols">` +
      (Object.keys(t.guideSections) as (keyof typeof t.guideSections)[])
        .filter((k) => typeof g[k] === "string" && g[k])
        .map((k) => `<div><h3>${esc(t.guideSections[k])}</h3><p>${esc(g[k] as string)}</p></div>`)
        .join("") +
      `</div><p class="small">${unmatched.length ? `<span class="warn">${esc(t.unmatched(unmatched.join(", ")))}</span>` : `<span class="ok">${t.allMatched}</span>`}</p>`;
  } catch (err) {
    if (selected.key === key) $("guide").innerHTML = `<p class="warn">${esc((err as Error).message || t.error)}</p>`;
  }
}

// ---------- 探査機の選択 ----------
function renderCraftButtons() {
  $("craft").innerHTML = CRAFT.map(
    (c) =>
      `<button data-k="${c.key}" aria-pressed="${c === selected}" style="--c:${c.color}"><i class="dot"></i><span class="nm">${esc(c.name[lang])}</span><small>${esc(t.launchYear(c.launch.slice(0, 4)))}</small></button>`,
  ).join("");
  $("craft")
    .querySelectorAll<HTMLButtonElement>("button")
    .forEach(
      (b) =>
        (b.onclick = () => {
          selected = CRAFT.find((c) => c.key === b.dataset.k)!;
          T0 = startOf(selected);
          time = Math.max(time, T0);
          history.replaceState(null, "", `?${new URLSearchParams({ ...(params.get("lang") ? { lang } : {}), craft: selected.key })}`);
          if (focusOn && "craft" in focusOn) focusOn = { craft: selected.key };
          renderCraftButtons();
          renderPovButton();
          renderSlides();
          renderGuide();
          update();
          // スライドショーの有無で 3D の幅が変わる
          window.dispatchEvent(new Event("resize"));
        }),
    );
}

// ---------- 再生（写真の日に来たら、少し止まって写真を見せる） ----------
const speeds = [0.5, 2, 5, 10];
const HOLD_MS = 3500;
/** 写真の日で止まっているあいだ（performance.now() の終わり） */
let hold: number | null = null;
$("speed").innerHTML = speeds.map((s) => `<option value="${s}" ${s === yearsPerSec ? "selected" : ""}>${t.speed(s)}</option>`).join("");
($("speed") as HTMLSelectElement).onchange = (e) => (yearsPerSec = Number((e.target as HTMLSelectElement).value));
function renderPlay() {
  $("play").textContent = playing ? "❚❚" : "▶";
  $("play").setAttribute("aria-label", playing ? t.pause : t.play);
  $("s-hold").classList.toggle("run", playing && hold != null);
}
$("play").onclick = () => {
  // 今（終わり）にいたら、選んでいる探査機の打ち上げの前から
  if (!playing && time >= T1) time = T0;
  playing = !playing;
  hold = null;
  focusOn = null;
  renderPlay();
};
$("now").onclick = () => {
  time = NOW;
  playing = false;
  hold = null;
  renderPlay();
  update();
};
$("whole").onclick = () => {
  focusOn = null;
  if (pov) $("pov").click();
  else scene.resetView();
};
($("time") as HTMLInputElement).oninput = (e) => {
  time = T0 + Number((e.target as HTMLInputElement).value) * (T1 - T0);
  playing = false;
  hold = null;
  renderPlay();
  update();
};
let last = performance.now();
scene.onFrame = () => {
  const n = performance.now();
  const dt = Math.min(0.1, (n - last) / 1000);
  last = n;
  if (!playing) return;
  if (hold != null) {
    if (n < hold) return;
    hold = null;
    renderPlay();
  }
  let next = Math.min(T1, time + dt * yearsPerSec * 365.25 * 86400_000);
  // 次の写真の日を越えるなら、その日で止める
  const s = slides.find((x) => x.t > time && x.t <= next);
  if (s) {
    next = s.t;
    hold = n + HOLD_MS;
  }
  time = next;
  if (time >= T1) {
    playing = false;
    hold = null;
  }
  renderPlay();
  update();
};

// ---------- 探査機から見る（実際の縮尺で、探査機の位置から太陽の方を見る） ----------
let pov = false;
function renderPovButton() {
  $("pov").textContent = pov ? t.povBack : t.pov(selected.name[lang]);
}
function updatePov() {
  if (!pov) return;
  const c = craftPath.get(selected.key)!.at(Math.min(time, craftPath.get(selected.key)!.end));
  const e = earth.at(time);
  if (!c || !e) return;
  const r = Math.hypot(...c);
  // 太陽の見かけの明るさ：1 au で −26.74 等。距離の2乗で暗くなる → m = −26.74 + 5·log10(r)
  const mag = -26.74 + 5 * Math.log10(r);
  const moon = 10 ** ((-12.74 - mag) / 2.5);
  // 探査機から見た、太陽と地球のあいだの角度
  const toSun = [-c[0], -c[1], -c[2]],
    toEarth = [e[0] - c[0], e[1] - c[1], e[2] - c[2]];
  const cos = (toSun[0] * toEarth[0] + toSun[1] * toEarth[1] + toSun[2] * toEarth[2]) / (Math.hypot(...toSun) * Math.hypot(...toEarth));
  const sep = (Math.acos(Math.min(1, cos)) * 180) / Math.PI;
  // 地球の軌道（1 au）の3倍ほどが入る細い視野にする
  const fov = Math.max(0.3, (2 * Math.atan(3 / r) * 180) / Math.PI);
  scene.lookFrom(toScene(c, "real"), new THREE.Vector3(0, 0, 0), fov);
  $("pov-info").innerHTML = `<b>${esc(t.povTitle(selected.name[lang]))}</b><div>${esc(t.povSun(mag.toFixed(1), moon >= 10 ? fmt(Math.round(moon)) : moon.toFixed(1)))}</div><div>${esc(t.povSep(sep < 1 ? sep.toFixed(2) : sep.toFixed(1)))}</div><div class="muted">${esc(t.povNote)}</div>`;
}
$("pov").onclick = () => {
  pov = !pov;
  $("pov-info").hidden = !pov;
  if (pov) {
    focusOn = null;
    if (scale !== "real") $("s-real").click();
    updatePov();
  } else scene.resetView();
  renderPovButton();
};

// ---------- 縮尺 ----------
for (const [id, s] of [
  ["s-log", "log"],
  ["s-real", "real"],
] as const)
  $(id).onclick = () => {
    scale = s;
    $("s-log").setAttribute("aria-pressed", String(s === "log"));
    $("s-real").setAttribute("aria-pressed", String(s === "real"));
    build();
  };

// ---------- 質問（AI） ----------
$("examples").innerHTML = t.askExamples.map((x) => `<button type="button" class="chip">${esc(x)}</button>`).join("");
$("examples").addEventListener("click", (e) => {
  const b = (e.target as HTMLElement).closest("button");
  if (b) ($("question") as HTMLInputElement).value = b.textContent ?? "";
});
$("ask-go").onclick = async () => {
  const question = ($("question") as HTMLInputElement).value.trim();
  if (!question) return;
  const btn = $("ask-go") as HTMLButtonElement;
  btn.disabled = true;
  $("answer").innerHTML = `<p class="muted">${t.asking}</p>`;
  try {
    const r = await fetch("/api/ask", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ question, craft: selected.key, lang }) });
    const j = await r.json();
    if (!r.ok) throw new Error(j.error);
    $("answer").innerHTML =
      j.answer
        .split(/\n+/)
        .map((x: string) => `<p>${esc(x)}</p>`)
        .join("") + `<p class="small">${j.unmatchedNumbers.length ? `<span class="warn">${esc(t.unmatched(j.unmatchedNumbers.join(", ")))}</span>` : `<span class="ok">${t.allMatched}</span>`}</p>`;
  } catch (err) {
    $("answer").innerHTML = `<p class="warn">${esc((err as Error).message || t.error)}</p>`;
  } finally {
    btn.disabled = false;
  }
};

renderPlay();
renderCraftButtons();
renderPovButton();
renderSlides();
renderGuide();
build();
// ?view=pov で、探査機から見る視点で開く（共有用）
if (params.get("view") === "pov") $("pov").click();
