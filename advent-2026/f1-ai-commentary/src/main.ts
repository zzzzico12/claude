import "./style.css";
import { mountAttribution } from "@advent/attribution";
import { detectEvents, type RaceEvent } from "../lib/events.js";
import { jaName } from "../lib/names.js";
import { carAt, decodeCars, flagAt, fmtClock, indexRace, leaderLap, orderAt, rainAt, type Race, type RaceIndex } from "../lib/race.js";
import { sources } from "../lib/sources.js";
import type { Commentary, Line } from "../lib/commentary.js";

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const SVG = "http://www.w3.org/2000/svg";
mountAttribution($("attribution"), sources, { lang: "ja" });

interface RaceSummary {
  id: string;
  title: string;
  note: string;
  date: string;
}

let list: RaceSummary[] = [];
let race: Race;
let ix: RaceIndex;
let cars: ReturnType<typeof decodeCars>;
let events: RaceEvent[] = [];
let lines: Line[] = [];
let T = -10; // スタートからの秒
let tEnd = 0;
let speed = 16;
let playing = false;
let lastFrame = 0;
let shown = -1; // 字幕に出した最後の実況の添字
let voiceOn = false;
let focusNums: number[] = [];
const retireAt = new Map<number, number>();

// ---- 読み上げ ----
/** 速さごとに、読み上げる実況の大事さの下限（字幕と履歴には全部出す） */
const minPriority = (s: number) => (s <= 1 ? 1 : s <= 4 ? 2 : 3);
let jaVoice: SpeechSynthesisVoice | null = null;
function pickVoice() {
  const vs = speechSynthesis.getVoices().filter((v) => v.lang.replace("_", "-").startsWith("ja"));
  // 高音質の声（拡張・プレミアム）があればそちらを使う
  jaVoice =
    vs.find((v) => /Premium|Enhanced|拡張|プレミアム/.test(v.name)) ??
    vs.find((v) => /Kyoko|Otoya|Hattori|O-ren|Google|Microsoft Nanami/.test(v.name)) ??
    vs[0] ??
    null;
}
if ("speechSynthesis" in window) {
  pickVoice();
  speechSynthesis.addEventListener?.("voiceschanged", pickVoice);
} else {
  $("voice").hidden = true;
}
/** 場面の大事さで声の速さと高さを変える。短い叫び（「来た！」など）はいちばん高く速く */
function tone(l: Line): { rate: number; pitch: number } {
  const shout = l.text.length <= 12 && /[！!]$/.test(l.text);
  const base = shout ? { rate: 1.3, pitch: 1.35 } : l.priority >= 3 ? { rate: 1.2, pitch: 1.2 } : l.priority === 2 ? { rate: 1.15, pitch: 1.1 } : { rate: 1.05, pitch: 1 };
  return { rate: base.rate + (speed >= 16 ? 0.15 : speed >= 4 ? 0.05 : 0), pitch: base.pitch };
}
let speakingPrio = 0;
let speakingSince = 0;
function speak(l: Line) {
  if (!voiceOn || l.priority < minPriority(speed)) return;
  // 前の文を読んでいる途中なら、大事な実況は割り込み、それ以外は飛ばす（遅れて読むと場面とずれるため）
  // ただし大事な場面の「叫び→中身」は続けて読む（読み始めて 4 秒以内の大事な文のあとは、割り込まずに並べる）
  if (speechSynthesis.speaking || speechSynthesis.pending) {
    if (l.priority < 3) return;
    const chain = speakingPrio >= 3 && performance.now() - speakingSince < 4000 && !speechSynthesis.pending;
    if (!chain) speechSynthesis.cancel();
  }
  const u = new SpeechSynthesisUtterance(l.text);
  u.lang = "ja-JP";
  if (jaVoice) u.voice = jaVoice;
  const { rate, pitch } = tone(l);
  u.rate = rate;
  u.pitch = pitch;
  u.onstart = () => {
    speakingPrio = l.priority;
    speakingSince = performance.now();
  };
  speechSynthesis.speak(u);
}
$("voice").addEventListener("click", () => {
  voiceOn = !voiceOn;
  $("voice").setAttribute("aria-pressed", String(voiceOn));
  $("voice").textContent = voiceOn ? "🔊 読み上げ中" : "🔇 読み上げ";
  if (!voiceOn) speechSynthesis.cancel();
  else if (shown >= 0) speak({ ...lines[shown], priority: 3 }); // 押したときに今の実況を 1 つ読む（ブラウザの決まりで、最初の読み上げは操作から）
});

// ---- 読み込み ----
async function init() {
  list = await (await fetch("/data/index.json")).json();
  $("races").innerHTML = list
    .map((r) => {
      const [year, ...rest] = r.title.replace(" 決勝", "").split(" ");
      return `<button type="button" role="radio" data-id="${r.id}" aria-checked="false"><span class="yr">${esc(year)}</span><b>${esc(rest.join(" ").replace(/GP$/, ""))}</b></button>`;
    })
    .join("");
  $("races").addEventListener("click", (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>("button");
    if (b) selectRace(b.dataset.id!);
  });
  const h = new URLSearchParams(location.hash.slice(1));
  await selectRace(list.find((r) => r.id === h.get("r"))?.id ?? list[0].id, Number(h.get("t")) || undefined);
}

async function selectRace(id: string, t?: number) {
  setPlaying(false);
  speechSynthesis?.cancel();
  for (const b of $("races").querySelectorAll("button")) b.setAttribute("aria-checked", String(b.dataset.id === id));
  $("race-note").textContent = "読み込み中…";
  const [r, c] = await Promise.all([
    fetch(`/data/${id}.json`).then((x) => x.json() as Promise<Race>),
    fetch(`/data/${id}-commentary.json`).then((x) => (x.ok ? (x.json() as Promise<Commentary>) : null)),
  ]);
  race = r;
  ix = indexRace(race);
  cars = decodeCars(race);
  events = detectEvents(race, ix);
  lines = c?.lines ?? [];
  retireAt.clear();
  for (const e of events) if (e.kind === "retire") retireAt.set(e.drivers[0], e.t);
  tEnd = (events.find((e) => e.kind === "finish")?.t ?? race.frameStart + race.frames * race.step - 60) + 30;
  $("race-note").textContent = `${race.title}（${race.date}）：${race.note}。全${race.laps}周` + (lines.length ? "" : "（実況はまだありません）");
  const seek = $<HTMLInputElement>("seek");
  seek.min = "-10";
  seek.max = String(Math.ceil(tEnd));
  drawTrack();
  drawMarks();
  drawFeed();
  drawEvents();
  seekTo(t ?? -10);
}

// ---- コース図 ----
let carEls = new Map<number, SVGGElement>();
function drawTrack() {
  const svg = $("track") as unknown as SVGSVGElement;
  const xs = race.track.map((p) => p[0]),
    ys = race.track.map((p) => -p[1]);
  const pad = 60;
  const [x0, x1, y0, y1] = [Math.min(...xs) - pad, Math.max(...xs) + pad, Math.min(...ys) - pad, Math.max(...ys) + pad];
  svg.setAttribute("viewBox", `${x0} ${y0} ${x1 - x0} ${y1 - y0}`);
  const w = Math.max(x1 - x0, y1 - y0);
  const d = race.track.map((p, i) => `${i ? "L" : "M"}${p[0]},${-p[1]}`).join("") + "Z";
  svg.innerHTML = `<path d="${d}" class="track-bg" style="stroke-width:${w / 28}"/><path d="${d}" class="track-line" style="stroke-width:${w / 110}"/>`;
  carEls = new Map();
  const r = w / 90;
  for (const dr of [...race.drivers].reverse()) {
    if (!cars.has(dr.num)) continue;
    const g = document.createElementNS(SVG, "g");
    g.classList.add("car");
    g.innerHTML = `<circle r="${r}" fill="${dr.color}" stroke="#0b0c10" stroke-width="${r / 4}"/><text y="${-r * 1.5}" font-size="${r * 1.9}">${esc(dr.code)}</text>`;
    svg.appendChild(g);
    carEls.set(dr.num, g);
  }
}

// ---- タイムライン ----
function drawMarks() {
  const span = tEnd + 10;
  $("marks").innerHTML = events
    .filter((e) => e.priority >= 2)
    .map(
      (e) =>
        `<button type="button" class="mark p${e.priority} k-${e.kind}" style="left:${(((e.t + 10) / span) * 100).toFixed(2)}%" data-t="${e.t}" title="${esc(`${e.lap}周目 ${e.summary}`)}"></button>`,
    )
    .join("");
}
$("marks").addEventListener("click", (e) => {
  const b = (e.target as HTMLElement).closest<HTMLElement>(".mark");
  if (b) seekTo(Number(b.dataset.t) - 8);
});
$<HTMLInputElement>("seek").addEventListener("input", (e) => seekTo(Number((e.target as HTMLInputElement).value)));

// ---- 実況の履歴・出来事の一覧 ----
function drawFeed() {
  $("feed").innerHTML = lines.length
    ? lines
        .map(
          (l, i) =>
            `<li data-i="${i}" data-t="${l.t}" class="p${l.priority}" hidden><span class="when">${l.lap}周目 · ${fmtClock(l.t)}</span><span class="text">${esc(l.text)}</span></li>`,
        )
        .join("")
    : `<li class="empty">このレースの実況はまだありません。</li>`;
}
function drawEvents() {
  const label: Record<string, string> = { lead: "首位", sc: "SC", vsc: "VSC", red: "赤旗", resume: "再開", finish: "ゴール", pit: "ピット", overtake: "順位", retire: "リタイア", penalty: "ペナルティ", rain: "雨", dry: "雨", battle: "接戦", fastest: "最速", standings: "順位表", start: "スタート", lap1: "1周目", finalLap: "最終周", scEnd: "SC", vscEnd: "VSC" };
  $("events").innerHTML = events
    .filter((e) => e.priority >= 1)
    .map((e) => `<li data-t="${e.t}" class="p${e.priority}"><span class="when">${e.lap}周目 · ${fmtClock(e.t)}</span><span class="tag">${label[e.kind] ?? e.kind}</span><span class="text">${esc(e.summary)}</span></li>`)
    .join("");
}
for (const id of ["feed", "events"])
  $(id).addEventListener("click", (e) => {
    const li = (e.target as HTMLElement).closest<HTMLElement>("li[data-t]");
    if (li) seekTo(Number(li.dataset.t) - 3);
  });

// ---- タブ ----
document.querySelector(".side-tabs")!.addEventListener("click", (e) => {
  const b = (e.target as HTMLElement).closest<HTMLElement>("button");
  if (!b?.dataset.tab) return;
  for (const x of document.querySelectorAll<HTMLElement>(".side-tabs button")) x.setAttribute("aria-selected", String(x === b));
  for (const p of document.querySelectorAll<HTMLElement>("[data-tab-panel]")) p.hidden = p.dataset.tabPanel !== b.dataset.tab;
});

// ---- 再生 ----
function setPlaying(p: boolean) {
  playing = p;
  $("play").textContent = p ? "PAUSE" : T >= tEnd ? "REPLAY" : "START";
  if (p) {
    if (T >= tEnd) seekTo(-10);
    lastFrame = performance.now();
    requestAnimationFrame(tick);
  }
}
$("play").addEventListener("click", () => setPlaying(!playing));
document.querySelector(".speeds")!.addEventListener("click", (e) => {
  const b = (e.target as HTMLElement).closest<HTMLElement>("button");
  if (!b?.dataset.speed) return;
  speed = Number(b.dataset.speed);
  for (const x of document.querySelectorAll<HTMLElement>(".speeds button")) x.setAttribute("aria-checked", String(x === b));
});

function tick(now: number) {
  if (!playing) return;
  const dt = Math.min(0.1, (now - lastFrame) / 1000);
  lastFrame = now;
  T = Math.min(tEnd, T + dt * speed);
  update(true);
  if (T >= tEnd) setPlaying(false);
  else requestAnimationFrame(tick);
}

function seekTo(t: number) {
  T = Math.max(-10, Math.min(tEnd, t));
  speechSynthesis?.cancel();
  // 字幕は、その時刻までの最後の実況にする（読み上げはしない）
  shown = -1;
  lines.forEach((l, i) => l.t <= T && (shown = i));
  update(false);
}

function update(live: boolean) {
  // 新しく時刻を過ぎた実況を字幕に出して読む
  let next = shown + 1;
  while (next < lines.length && lines[next].t <= T) {
    shown = next;
    if (live) speak(lines[next]);
    next++;
  }
  const cur = shown >= 0 ? lines[shown] : null;
  const fresh = cur && T - cur.t < 25;
  $("caption").innerHTML = cur ? `<span class="when">${cur.lap}周目</span>${esc(cur.text)}` : "";
  $("caption").classList.toggle("old", !fresh);
  focusNums = fresh ? cur!.drivers : [];
  for (const li of $("feed").querySelectorAll<HTMLElement>("li[data-i]")) {
    const i = Number(li.dataset.i);
    li.hidden = i > shown;
    li.classList.toggle("now", i === shown);
  }
  // 実況の一覧を、今の実況が見えるところまでスクロールする（ページ全体は動かさない）
  const nowLi = $("feed").querySelector<HTMLElement>("li.now");
  const box = $("feed").closest<HTMLElement>(".side-body")!;
  if (nowLi && box.offsetParent && (nowLi.offsetTop < box.scrollTop || nowLi.offsetTop + nowLi.offsetHeight > box.scrollTop + box.clientHeight))
    box.scrollTop = nowLi.offsetTop - box.clientHeight + nowLi.offsetHeight + 8;

  // 車
  for (const [n, g] of carEls) {
    const c = cars.get(n)!;
    const p = carAt(race, c, T);
    const out = retireAt.has(n) && T > retireAt.get(n)! + 20;
    g.style.display = p && !out ? "" : "none";
    if (p) g.setAttribute("transform", `translate(${p[0]},${-p[1]})`);
    g.classList.toggle("focus", focusNums.includes(n));
  }
  // 上の帯
  const lap = Math.max(0, leaderLap(ix, T));
  $("lap").textContent = T < 0 ? "スタート前" : `LAP ${lap} / ${race.laps}`;
  $("clock").textContent = (T < 0 ? "-" : "") + fmtClock(Math.abs(T));
  const f = flagAt(race, T);
  const fl = $("flag");
  fl.hidden = f === "GREEN" || T < 0;
  fl.textContent = { SC: "SAFETY CAR", VSC: "VIRTUAL SC", RED: "RED FLAG", CHEQUERED: "CHEQUERED", YELLOW: "YELLOW", GREEN: "" }[f];
  fl.className = `flag f-${f}`;
  $("rain").hidden = !rainAt(race, T);
  $<HTMLInputElement>("seek").value = String(T);
  drawTower();
  if (!live || Math.floor(T) % 5 === 0) history.replaceState(null, "", `#r=${race.id}&t=${Math.floor(T)}`);
}

function drawTower() {
  const order = orderAt(ix, T);
  const inPit = new Set(race.pits.filter(([t, , , d]) => T >= t && T <= t + Math.min(60, typeof d === "number" ? d : 25)).map((p) => p[1]));
  $("tower").innerHTML = order
    .map((n, i) => {
      const d = ix.byNum.get(n);
      if (!d) return "";
      const dns = d.status === "出走せず";
      const out = dns || (retireAt.has(n) && T > retireAt.get(n)!);
      const iv = ix.interval.valueAt(n, T);
      const gap = dns ? "DNS" : out ? "OUT" : inPit.has(n) ? "PIT" : i === 0 ? "LEADER" : typeof iv === "number" ? `+${iv.toFixed(1)}` : typeof iv === "string" ? iv.replace(" LAP", "L").replace("S", "") : "";
      const cls = [focusNums.includes(n) ? "focus" : "", out ? "out" : "", inPit.has(n) ? "pit" : ""].join(" ");
      return `<li class="${cls}"><span class="pos">${i + 1}</span><span class="bar" style="background:${d.color}"></span><span class="code">${esc(d.code)}</span><span class="name">${esc(jaName(d.code, d.name))}</span><span class="gap">${esc(gap)}</span></li>`;
    })
    .join("");
}

init().catch((e) => ($("race-note").textContent = `読み込めませんでした：${e}`));
