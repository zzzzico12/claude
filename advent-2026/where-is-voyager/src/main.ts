import "./style.css";
import { mountAttribution } from "@advent/attribution";
import * as THREE from "three";
import { AU_KM, BODIES, bodyName, C_KM_S, CRAFT, type Craft } from "../lib/craft.js";
import { bigKm, duration } from "../lib/format.js";
import { CONSTELLATIONS } from "../lib/constellations.js";
import { PHOTOS, photoPage, photoUrl } from "../lib/photos.js";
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
  ["l-dsn", t.dsnTitle],
  ["send", t.send],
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
// 年表は打ち上げから 2040 年まで（今日より先は予報）
const T1 = Date.parse(data.until);
const NOW = Math.min(Date.now(), T1);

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
// ?date=1979-03-05 で、その日から始める（共有用）
const dateParam = Date.parse(new URLSearchParams(location.search).get("date") ?? "");
let time = Number.isFinite(dateParam) ? Math.min(T1, Math.max(T0, dateParam)) : NOW;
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
  updatePov();
  renderPhoto();
  $("date").innerHTML = `${dateFmt.format(new Date(time))}${time > NOW + 2 * 86400_000 ? ` <small>${t.future}</small>` : ""}`;
  ($("time") as HTMLInputElement).value = String((time - T0) / (T1 - T0));
  renderNumbers();
}

// ---------- 数字（地球からの距離・電波の時間） ----------
function renderNumbers() {
  const p = craftPath.get(selected.key)!;
  const live = Math.abs(time - NOW) < 2 * 86400_000 ? now?.rows.find((r) => r.key === selected.key) : undefined;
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
      note = time > NOW ? t.futureNote : t.replayNote;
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

// ---------- A. 今、地球と話している？（NASA DSN Now。1分ごと） ----------
interface Link {
  craft: string;
  station: { ja: string; en: string };
  dish: string;
  diameterM: number;
  receiving: boolean;
  sending: boolean;
  powerDbm: number | null;
  dataRate: number | null;
}
let dsn: { at: number; links: Link[] } | null = null;
async function loadDsn() {
  try {
    const r = await fetch("/api/dsn");
    if (r.ok) dsn = await r.json();
  } catch {
    // 取れなければ前の値のまま
  }
  renderDsn();
}
function renderDsn() {
  const links = dsn?.links.filter((l) => l.craft === selected.key) ?? [];
  const card = $("dsn-card");
  card.classList.toggle("on", links.length > 0);
  if (!dsn) {
    $("v-dsn").textContent = "—";
    $("v-dsn-sub").textContent = "";
    return;
  }
  const at = t.dsnAt(new Intl.DateTimeFormat(en ? "en-GB" : "ja-JP", { hour: "2-digit", minute: "2-digit" }).format(new Date(dsn.at)));
  if (!links.length) {
    $("v-dsn").textContent = t.dsnNo;
    $("v-dsn-sub").textContent = `${t.dsnNoSub}（${at}）`;
    return;
  }
  const l = links[0];
  $("v-dsn").textContent = `● ${t.dsnYes(l.station[lang])}`;
  const parts = [t.dsnDish(l.dish, l.diameterM), [l.receiving ? t.dsnReceiving : "", l.sending ? t.dsnSending : ""].filter(Boolean).join("・")];
  // dBm → ワット：P[W] = 10^((dBm − 30) / 10)
  if (l.receiving && l.powerDbm != null) parts.push(t.dsnPower(l.powerDbm, `10^${Math.round((l.powerDbm - 30) / 10)}`));
  if (l.receiving && l.dataRate != null) parts.push(t.dsnRate(fmt(l.dataRate)));
  parts.push(at);
  $("v-dsn-sub").textContent = parts.join(" ／ ");
}
loadDsn();
setInterval(loadDsn, 60_000);

// ---------- B. 今、メッセージを送ったら？ ----------
let msg: { sent: number; arrive: number; reply: number; craft: string } | null = null;
let pulse: { start: number; craft: string } | null = null;
const pulseMarker = scene.marker("", "#9ff3ff", 1.4, "pulse");
pulseMarker.sprite.visible = false;
const clockFmt = new Intl.DateTimeFormat(en ? "en-GB" : "ja-JP", { month: en ? "short" : "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
$("send").onclick = () => {
  const live = now?.rows.find((r) => r.key === selected.key);
  if (!live || Math.abs(time - NOW) > 2 * 86400_000) {
    $("v-msg").textContent = t.sendNeedsNow;
    return;
  }
  const sent = Date.now();
  msg = { sent, arrive: sent + live.lightSec * 1000, reply: sent + live.lightSec * 2000, craft: selected.key };
  pulse = { start: performance.now(), craft: selected.key };
  renderMsg();
};
function renderMsg() {
  if (!msg || msg.craft !== selected.key) {
    $("v-msg").textContent = "";
    return;
  }
  const left = Math.max(0, msg.arrive - Date.now()) / 1000;
  const hh = Math.floor(left / 3600),
    mm = Math.floor((left % 3600) / 60),
    ss = Math.floor(left % 60);
  $("v-msg").innerHTML = [t.msgArrive(clockFmt.format(new Date(msg.arrive))), t.msgReply(clockFmt.format(new Date(msg.reply))), left > 0 ? t.msgLeft(`${hh}:${String(mm).padStart(2, "0")}:${String(ss).padStart(2, "0")}`) : t.msgArrived].map((x) => `<div>${esc(x)}</div>`).join("");
}
setInterval(renderMsg, 1000);
/** 電波が地球から探査機へ進む様子（実際は何時間もかかるので、6秒に縮めて見せる） */
const PULSE_MS = 6000;
function updatePulse() {
  if (!pulse) {
    pulseMarker.sprite.visible = false;
    return;
  }
  const f = (performance.now() - pulse.start) / PULSE_MS;
  const e = earth.at(time);
  const c = craftPath.get(pulse.craft)!.at(Math.min(time, craftPath.get(pulse.craft)!.end));
  if (f > 1 || !e || !c) {
    pulse = null;
    pulseMarker.sprite.visible = false;
    return;
  }
  // 実際の空間でまっすぐ進む点を、画面の縮尺に直す
  pulseMarker.sprite.visible = true;
  pulseMarker.sprite.position.copy(toScene([e[0] + (c[0] - e[0]) * f, e[1] + (c[1] - e[1]) * f, e[2] + (c[2] - e[2]) * f], scale));
}

// ---------- G. その日に撮った写真（最接近の前後45日に出す） ----------
const PHOTO_WINDOW = 45 * 86400_000;
let shownPhoto = "";
function renderPhoto() {
  const at = (p: (typeof PHOTOS)[number]) => (p.date ? Date.parse(p.date) : Date.parse(data.milestones.find((m) => m.craft === p.craft && m.body === p.body)?.time ?? "1900-01-01"));
  const p = PHOTOS.find((x) => x.craft === selected.key && Math.abs(at(x) - time) < PHOTO_WINDOW);
  const el = $("photo") as HTMLAnchorElement;
  if (!p || pov) {
    el.hidden = true;
    shownPhoto = "";
    return;
  }
  if (shownPhoto === p.nasaId) return;
  shownPhoto = p.nasaId;
  (document.getElementById("photo-img") as HTMLImageElement).src = photoUrl(p.nasaId, "medium");
  $("photo-cap").textContent = `${p.title[lang]}（NASA/JPL ${p.nasaId}）`;
  el.href = photoPage(p.nasaId);
  el.hidden = false;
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
          renderPovButton();
          renderDsn();
          renderMsg();
          update();
        }),
    );
  // 旅の節目：打ち上げ・最接近（軌道から計算）・1光日・太陽からの距離（これまでと、これから）を時刻の順に
  const ms = data.milestones.filter((m) => m.craft === selected.key);
  const photoFor = (body?: number) => PHOTOS.find((p) => p.craft === selected.key && p.body != null && p.body === body);
  const items: { t: number; text: string; kind: string; photo?: string }[] = [
    { t: Date.parse(selected.launch), text: t.launched(""), kind: "launch" },
    ...ms.map((m) => ({ t: Date.parse(m.time), text: t.flyby(bodyName(m.body)[lang], fmt(m.km)), kind: "flyby", photo: photoFor(m.body)?.nasaId })),
    ...PHOTOS.filter((p) => p.craft === selected.key && p.date).map((p) => ({ t: Date.parse(p.date!), text: p.title[lang], kind: "photo-item", photo: p.nasaId })),
    ...data.events.filter((e) => e.craft === selected.key).map((e) => ({ t: Date.parse(e.time), text: e.kind === "lightday" ? t.lightDay : t.auPassed(e.value), kind: "event" })),
  ].sort((a, b) => a.t - b.t);
  $("flybys").innerHTML = items
    .map((x) => `<li class="${x.kind} ${x.t > NOW ? "future" : ""}"><button data-t="${x.t}"><span>${dateFmt.format(new Date(x.t))}</span>${x.photo ? `<img src="${photoUrl(x.photo, "thumb")}" alt="" loading="lazy" />` : ""}${esc(x.text)}${x.t > NOW ? ` <em>${t.future}</em>` : ""}</button></li>`)
    .join("");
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
  $("ticks").innerHTML =
    items.map((x) => `<i class="${x.kind}" style="left:${((x.t - T0) / (T1 - T0)) * 100}%;background:${selected.color}"></i>`).join("") +
    `<b class="now-mark" style="left:${((NOW - T0) / (T1 - T0)) * 100}%"></b><span class="future-zone" style="left:${((NOW - T0) / (T1 - T0)) * 100}%"></span>`;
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
  if (!playing && time >= T1) time = T0; // 終わり（2040年）にいたら、最初から
  playing = !playing;
  renderPlay();
};
$("now").onclick = () => {
  time = NOW;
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
  updatePulse();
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

// ---------- F. 探査機から見る（実際の縮尺で、探査機の位置から太陽の方を見る） ----------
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
  const fov = Math.max(0.3, ((2 * Math.atan(3 / r)) * 180) / Math.PI);
  scene.lookFrom(toScene(c as Vec, "real"), new THREE.Vector3(0, 0, 0), fov);
  $("pov-info").innerHTML = `<b>${esc(t.povTitle(selected.name[lang]))}</b><div>${esc(t.povSun(mag.toFixed(1), moon >= 10 ? fmt(Math.round(moon)) : moon.toFixed(1)))}</div><div>${esc(t.povSep(sep < 1 ? sep.toFixed(2) : sep.toFixed(1)))}</div><div class="muted">${esc(t.povNote)}</div>`;
}
$("pov").onclick = () => {
  pov = !pov;
  $("pov-info").hidden = !pov;
  if (pov) {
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
renderCraft();
renderPovButton();
build();
// ?view=pov で、探査機から見る視点で開く（共有用）
if (new URLSearchParams(location.search).get("view") === "pov") $("pov").click();
