import "./style.css";
import { mountAttribution } from "@advent/attribution";
import * as THREE from "three";
import { AU_KM, BODIES, bodyName, C_KM_S, CRAFT, type Craft } from "../lib/craft.js";
import { bigKm, duration } from "../lib/format.js";
import { RECORDED } from "../lib/missions.js";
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
  ["journey-note", t.journeyNote],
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
const monthFmt = new Intl.DateTimeFormat(en ? "en-GB" : "ja-JP", { year: "numeric", month: en ? "short" : "numeric", timeZone: "UTC" });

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
    renderCards();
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
/** カードを押したときに追いかけるもの（天体か探査機） */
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
  renderPhoto();
  markActiveCard();
  $("date").textContent = dateFmt.format(new Date(time));
  ($("time") as HTMLInputElement).value = String((time - T0) / (T1 - T0));
  renderNumbers();
}

// ---------- 数字（地球からの距離・電波の時間） ----------
function earthKmAt(c: Craft, ms: number): number | null {
  const p = craftPath.get(c.key)!.at(Math.min(ms, craftPath.get(c.key)!.end));
  const e = earth.at(ms);
  return p && e && ms >= craftPath.get(c.key)!.start ? dist(p, e) * AU_KM : null;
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

// ---------- 旅の節目（写真のカード） ----------
interface Card {
  t: number;
  kind: "launch" | "flyby" | "photo" | "event" | "recorded" | "now";
  title: string;
  sub: string;
  photo?: Photo;
  body?: number;
  url?: string;
  month?: boolean;
}

function photoTime(p: Photo): number {
  if (p.date) return Date.parse(p.date);
  const m = data.milestones.find((x) => x.craft === p.craft && x.body === p.body);
  return m ? Date.parse(m.time) : NaN;
}

function cardsFor(c: Craft): Card[] {
  const photos = PHOTOS.filter((p) => p.craft === c.key);
  const launchPhoto = photos.find((p) => p.launch);
  const cards: Card[] = [
    { t: Date.parse(c.launch), kind: "launch", title: t.cardLaunch, sub: launchPhoto?.title[lang] ?? "", photo: launchPhoto },
    // 最接近：軌道から計算した日時と距離。同じ天体に何度も近づいたときは、写真は最初の回にだけ付ける
    ...data.milestones
      .filter((m) => m.craft === c.key)
      .map((m, i, all) => ({
        t: Date.parse(m.time),
        kind: "flyby" as const,
        title: t.cardFlyby(bodyName(m.body)[lang]),
        sub: t.cardFlybySub(fmt(m.km)),
        body: m.body,
        photo: all.findIndex((x) => x.body === m.body) === i ? photos.find((p) => p.body === m.body) : undefined,
      })),
    ...photos.filter((p) => p.date && !p.launch).map((p) => ({ t: Date.parse(p.date!), kind: "photo" as const, title: p.title[lang], sub: p.credit, photo: p })),
    ...data.events.filter((e) => e.craft === c.key).map((e) => ({ t: Date.parse(e.time), kind: "event" as const, title: e.kind === "lightday" ? t.lightDay : t.auPassed(e.value), sub: t.computed })),
    ...RECORDED.filter((r) => r.craft === c.key).map((r) => ({
      t: Date.parse(r.date),
      kind: "recorded" as const,
      title: r.title[lang],
      sub: t.announced(r.url.includes("jaxa") ? "JAXA" : "NASA") + (r.month ? t.monthOnly : ""),
      url: r.url,
      month: r.month,
    })),
  ];
  const km = now?.rows.find((r) => r.key === c.key)?.earthKm ?? earthKmAt(c, NOW);
  cards.push({ t: NOW, kind: "now", title: t.cardNow, sub: km == null ? "" : t.cardNowSub(bigKm(km, lang)) });
  return cards.sort((a, b) => a.t - b.t);
}

let cards: Card[] = [];
function renderCards() {
  cards = cardsFor(selected);
  $("l-journey").textContent = t.journey(selected.name[lang]);
  $("cards").style.setProperty("--c", selected.color);
  $("cards").innerHTML = cards
    .map((x, i) => {
      const tile = x.photo
        ? `<img src="${photoUrl(x.photo.nasaId, "thumb")}" alt="" loading="lazy" />`
        : `<span class="tile k-${x.kind}" style="--b:${x.body ? (BODIES.find((b) => b.id === x.body)?.color ?? "#ffcc55") : selected.color}">${esc(x.body ? bodyName(x.body)[lang] : x.kind === "event" ? "◎" : x.kind === "now" ? "●" : "★")}</span>`;
      return `<li class="card k-${x.kind}"><button data-i="${i}"><span class="pic">${tile}</span><span class="when">${esc((x.month ? monthFmt : dateFmt).format(new Date(x.t)))}</span><b>${esc(x.title)}</b><small>${esc(x.sub)}</small></button></li>`;
    })
    .join("");
  $("cards")
    .querySelectorAll<HTMLButtonElement>("button")
    .forEach((b) => (b.onclick = () => openCard(cards[Number(b.dataset.i)])));
  // 年表の目盛り
  $("ticks").innerHTML = cards.map((x) => `<i class="k-${x.kind}" style="left:${((x.t - T0) / (T1 - T0)) * 100}%;background:${selected.color}"></i>`).join("");
  activeCard = -1;
  markActiveCard();
}

function openCard(x: Card) {
  time = x.t;
  playing = false;
  renderPlay();
  if (pov) $("pov").click();
  // 最接近は天体に、ほかは探査機に近づいて見る
  focusOn = x.kind === "flyby" && x.body !== 10 ? { body: x.body! } : { craft: selected.key };
  update();
  const v = "body" in focusOn ? planetMarkers.get(focusOn.body)!.sprite.position : craftMarkers.get(selected.key)!.sprite.position;
  // 半径（見やすい縮尺の単位）：最接近は天体のまわりを大きく、ほかは探査機のまわりを広めに
  scene.focus(v.clone(), scale === "log" ? (x.kind === "flyby" ? 3 : 12) : x.kind === "flyby" ? 0.5 : 3);
}

/** 今の時刻までで、いちばん新しいカードを目立たせる（再生中は、そのカードが見えるように横に送る） */
let activeCard = -1;
function markActiveCard() {
  let i = -1;
  for (let k = 0; k < cards.length; k++) if (cards[k].t <= time + 60_000) i = k;
  if (i === activeCard) return;
  activeCard = i;
  const list = $("cards");
  list.querySelectorAll("li").forEach((li, k) => {
    li.classList.toggle("on", k === i);
    li.classList.toggle("past", k < i);
  });
  const li = list.children[i] as HTMLElement | undefined;
  if (li) list.scrollTo({ left: li.offsetLeft - list.clientWidth / 2 + li.clientWidth / 2, behavior: playing ? "smooth" : "auto" });
}

// ---------- 写真（節目の前後45日、3Dの上に大きく出す） ----------
const PHOTO_WINDOW = 45 * 86400_000;
let shownPhoto = "";
const img = $("photo-img") as HTMLImageElement;
// medium がない写真は small、それもなければ thumb
img.onerror = () => {
  const id = shownPhoto;
  if (img.src.endsWith("~medium.jpg")) img.src = photoUrl(id, "small");
  else if (img.src.endsWith("~small.jpg")) img.src = photoUrl(id, "thumb");
};
function renderPhoto() {
  const p = PHOTOS.find((x) => x.craft === selected.key && Math.abs(photoTime(x) - time) < PHOTO_WINDOW);
  const el = $("photo");
  if (!p || pov) {
    el.hidden = true;
    shownPhoto = "";
    return;
  }
  if (shownPhoto === p.nasaId) return;
  shownPhoto = p.nasaId;
  img.src = photoUrl(p.nasaId, "medium");
  $("photo-title").textContent = p.title[lang];
  $("photo-credit").textContent = `${p.credit} · ${p.nasaId}`;
  const a = $("photo-link") as HTMLAnchorElement;
  a.href = photoPage(p.nasaId);
  a.textContent = t.viewPage;
  el.hidden = false;
}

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
      (Object.keys(t.guideSections) as (keyof typeof t.guideSections)[])
        .filter((k) => typeof g[k] === "string" && g[k])
        .map((k) => `<h3>${esc(t.guideSections[k])}</h3><p>${esc(g[k] as string)}</p>`)
        .join("") + `<p class="small">${unmatched.length ? `<span class="warn">${esc(t.unmatched(unmatched.join(", ")))}</span>` : `<span class="ok">${t.allMatched}</span>`}</p>`;
  } catch (err) {
    if (selected.key === key) $("guide").innerHTML = `<p class="warn">${esc((err as Error).message || t.error)}</p>`;
  }
}

// ---------- 探査機の選択 ----------
function renderCraftButtons() {
  $("craft").innerHTML = CRAFT.map((c) => `<button data-k="${c.key}" aria-pressed="${c === selected}" style="--c:${c.color}">${esc(c.name[lang])}</button>`).join("");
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
          renderCards();
          renderGuide();
          shownPhoto = "";
          update();
        }),
    );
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
  // 今（終わり）にいたら、選んでいる探査機の打ち上げから
  if (!playing && time >= T1) time = T0;
  playing = !playing;
  renderPlay();
};
$("now").onclick = () => {
  time = NOW;
  playing = false;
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
  renderPhoto();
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
renderCards();
renderGuide();
build();
// ?view=pov で、探査機から見る視点で開く（共有用）
if (params.get("view") === "pov") $("pov").click();
