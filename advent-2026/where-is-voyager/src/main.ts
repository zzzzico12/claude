import "./style.css";
import { mountAttribution } from "@advent/attribution";
import * as THREE from "three";
import { AU_KM, BODIES, bodyName, C_KM_S, CRAFT, type Craft } from "../lib/craft.js";
import { bigKm, duration } from "../lib/format.js";
import { CONSTELLATIONS } from "../lib/constellations.js";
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
  ["now", t.now],
  ["l-earth", t.fromEarth],
  ["l-radio", t.radio],
  ["l-flybys", t.flybys],
  ["l-heading", t.heading],
  ["l-ask", t.askTitle],
  ["ask-go", t.askButton],
  ["ask-limit", t.askLimit],
  ["scale-note", t.scaleNote],
] as const)
  $(id).textContent = text;
$("lang").onclick = () => switchLang(en ? "ja" : "en");
($("question") as HTMLInputElement).placeholder = t.askPlaceholder;
mountAttribution($("attribution"), en ? sourcesEn : sources, { lang });

const dateFmt = new Intl.DateTimeFormat(en ? "en-GB" : "ja-JP", { year: "numeric", month: en ? "short" : "numeric", day: "numeric", timeZone: "UTC" });

// ---------- データ ----------
const data = (await fetch("/data/trajectories.json").then((r) => r.json())) as Trajectories;
const craftPath = new Map(CRAFT.map((c) => [c.key, new Path(data.craft[c.key])]));
const bodyPath = new Map(BODIES.map((b) => [b.id, new Path(data.bodies[b.id])]));
const earth = bodyPath.get(399)!;
const T0 = Math.min(...CRAFT.map((c) => Date.parse(c.launch)));
const T1 = Math.min(Date.now(), Date.parse(data.until));

let now: { at: string; rows: { key: string; earthKm: number; lightSec: number; sunKm: number; sunKmPerS: number; constellation: string }[] } | null = null;
fetch("/api/now")
  .then((r) => (r.ok ? r.json() : null))
  .then((j) => {
    now = j;
    update();
  })
  .catch(() => {});

// ---------- 3D ----------
const scene = new SolarScene($("three"));
let scale: Scale = "log";
let time = T1;
let playing = false;
let yearsPerSec = 2;
let selected: Craft = CRAFT.find((c) => c.key === new URLSearchParams(location.search).get("craft")) ?? CRAFT[0];

const planetMarkers = new Map<number, Marker>();
const craftMarkers = new Map<string, Marker>();
let orbitLines: THREE.Line[] = [];
const trails = new Map<string, { line: THREE.Line; path: Path }>();

/** 縮尺を変えたら、線を引き直す */
function build() {
  for (const l of orbitLines) scene.scene.remove(l);
  for (const { line } of trails.values()) scene.scene.remove(line);
  orbitLines = [];
  trails.clear();
  for (const b of BODIES) {
    const p = bodyPath.get(b.id)!;
    const pts: THREE.Vector3[] = [];
    // 軌道は、データの範囲のうち公転1周ぶん（外の惑星は 1977 年からの分だけ）
    for (let i = 0; i < p.t.count; i++) pts.push(toScene([p.xyz[i * 3], p.xyz[i * 3 + 1], p.xyz[i * 3 + 2]], scale));
    orbitLines.push(scene.line(pts, b.color, 0.22));
    if (!planetMarkers.has(b.id)) planetMarkers.set(b.id, scene.marker(b.name[lang], b.color, b.size, "planet"));
  }
  for (const c of CRAFT) {
    const p = craftPath.get(c.key)!;
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i < p.t.count; i++) pts.push(toScene([p.xyz[i * 3], p.xyz[i * 3 + 1], p.xyz[i * 3 + 2]], scale));
    trails.set(c.key, { line: scene.line(pts, c.color, 0.9), path: p });
    if (!craftMarkers.has(c.key)) craftMarkers.set(c.key, scene.marker(c.name[lang], c.color, 1.6, "craft"));
  }
  update();
}

function update() {
  for (const b of BODIES) {
    const p = bodyPath.get(b.id)!.at(time);
    const m = planetMarkers.get(b.id)!;
    m.sprite.visible = !!p;
    if (p) m.sprite.position.copy(toScene(p, scale));
  }
  for (const c of CRAFT) {
    const { line, path } = trails.get(c.key)!;
    // 旅の跡は、打ち上げから今の時刻まで
    const n = time < path.t.start ? 0 : Math.min(path.t.count, Math.floor((time - path.t.start) / (path.t.stepDays * 86400_000)) + 1);
    line.geometry.setDrawRange(0, n);
    (line.material as THREE.LineBasicMaterial).opacity = c === selected ? 0.95 : 0.4;
    const p = path.at(Math.min(time, path.end));
    const m = craftMarkers.get(c.key)!;
    m.sprite.visible = !!p && time >= path.t.start;
    if (p) m.sprite.position.copy(toScene(p, scale));
    m.label.element.classList.toggle("on", c === selected);
  }
  $("date").textContent = dateFmt.format(new Date(time));
  ($("time") as HTMLInputElement).value = String((time - T0) / (T1 - T0));
  renderNumbers();
}

// ---------- 数字（地球からの距離・電波の時間） ----------
function renderNumbers() {
  const p = craftPath.get(selected.key)!;
  const live = time >= T1 - 2 * 86400_000 ? now?.rows.find((r) => r.key === selected.key) : undefined;
  let km: number | null = null;
  let lightSec: number | null = null;
  let note = "";
  if (time < p.t.start) note = t.notYet;
  else if (live) {
    km = live.earthKm;
    lightSec = live.lightSec;
    note = t.liveNote(now!.at.slice(0, 16).replace("T", " ") + " UTC");
  } else {
    const c = p.at(Math.min(time, p.end));
    const e = earth.at(time);
    if (c && e) {
      km = dist(c as Vec, e as Vec) * AU_KM;
      lightSec = km / C_KM_S;
      note = t.replayNote;
    } else note = t.noData;
  }
  $("v-earth").textContent = km == null ? "—" : bigKm(km, lang);
  $("v-earth-sub").textContent = km == null ? "" : `${fmt(km / AU_KM, 1)} ${t.au}`;
  $("v-radio").textContent = lightSec == null ? "—" : duration(lightSec, lang);
  $("v-note").textContent = note;
  // 向かっている方向（今のときだけ。Horizons の星座と、太陽から遠ざかる速さ）
  if (live) {
    const c = CONSTELLATIONS[live.constellation]?.[lang] ?? live.constellation;
    const auYr = (live.sunKmPerS * 365.25 * 86400) / AU_KM;
    $("v-heading").textContent = t.headingValue(c);
    $("v-heading-sub").textContent = auYr >= 0 ? t.headingSub(fmt(auYr, 1)) : t.headingToward(fmt(-auYr, 1));
  } else {
    $("v-heading").textContent = "—";
    $("v-heading-sub").textContent = t.headingOnlyNow;
  }
}

// ---------- 探査機の選択・最接近 ----------
function renderCraft() {
  $("craft").innerHTML = CRAFT.map((c) => `<button data-k="${c.key}" aria-pressed="${c === selected}" style="--c:${c.color}">${esc(c.name[lang])}</button>`).join("");
  $("craft")
    .querySelectorAll<HTMLButtonElement>("button")
    .forEach(
      (b) =>
        (b.onclick = () => {
          selected = CRAFT.find((c) => c.key === b.dataset.k)!;
          history.replaceState(null, "", `?${new URLSearchParams({ ...(new URLSearchParams(location.search).get("lang") ? { lang } : {}), craft: selected.key })}`);
          renderCraft();
          update();
        }),
    );
  const ms = data.milestones.filter((m) => m.craft === selected.key);
  $("flybys").innerHTML =
    `<li class="launch"><button data-t="${Date.parse(selected.launch)}"><span>${dateFmt.format(new Date(selected.launch))}</span>${esc(t.launched(""))}</button></li>` +
    ms.map((m) => `<li><button data-t="${Date.parse(m.time)}"><span>${dateFmt.format(new Date(m.time))}</span>${esc(t.flyby(bodyName(m.body)[lang], fmt(m.km)))}</button></li>`).join("");
  $("flybys")
    .querySelectorAll<HTMLButtonElement>("button")
    .forEach(
      (b) =>
        (b.onclick = () => {
          time = Number(b.dataset.t);
          playing = false;
          renderPlay();
          update();
        }),
    );
  // 年表の目盛り（打ち上げと最接近）
  $("ticks").innerHTML = [Date.parse(selected.launch), ...ms.map((m) => Date.parse(m.time))]
    .map((x) => `<i style="left:${((x - T0) / (T1 - T0)) * 100}%;background:${selected.color}"></i>`)
    .join("");
}

// ---------- 再生 ----------
const speeds = [0.5, 2, 5, 10];
$("speed").innerHTML = speeds.map((s) => `<option value="${s}" ${s === yearsPerSec ? "selected" : ""}>${t.speed(s)}</option>`).join("");
($("speed") as HTMLSelectElement).onchange = (e) => (yearsPerSec = Number((e.target as HTMLSelectElement).value));
function renderPlay() {
  $("play").textContent = playing ? "❚❚" : "▶";
  $("play").setAttribute("aria-label", playing ? t.pause : t.play);
}
$("play").onclick = () => {
  if (!playing && time >= T1) time = T0; // 終わりにいたら、最初から
  playing = !playing;
  renderPlay();
};
$("now").onclick = () => {
  time = T1;
  playing = false;
  renderPlay();
  update();
};
($("time") as HTMLInputElement).oninput = (e) => {
  time = T0 + Number((e.target as HTMLInputElement).value) * (T1 - T0);
  playing = false;
  renderPlay();
  update();
};
let last = performance.now();
scene.onFrame = () => {
  const n = performance.now();
  const dt = Math.min(0.1, (n - last) / 1000);
  last = n;
  if (!playing) return;
  time = Math.min(T1, time + dt * yearsPerSec * 365.25 * 86400_000);
  if (time >= T1) {
    playing = false;
    renderPlay();
  }
  update();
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
renderCraft();
build();
