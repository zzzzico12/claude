import "./style.css";
import { mountAttribution } from "@advent/attribution";
import { detectEvents, type RaceEvent } from "../lib/events.js";
import { carAt, decodeCars, flagAt, fmtClock, indexRace, leaderLap, orderAt, pitLaneStarters, rainAt, type Race, type RaceIndex } from "../lib/race.js";
import { sources } from "../lib/sources.js";
import type { Commentary, Line } from "../lib/commentary.js";
import type { Article } from "../lib/article.js";
import { termText, type RcFile, type RcItem } from "../lib/rc.js";
import { jaName, jaTeam } from "../lib/names.js";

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
type Style = "standard" | "beginner" | "kids";
let style: Style = "standard";
let rcItems: RcItem[] = [];
let article: Article | null = null;
let T = -10; // スタートからの秒
let tEnd = 0;
let speed = 16;
let playing = false;
let lastFrame = 0;
let shown = -1; // 字幕に出した最後の実況の添字
let voiceOn = false;
let focusNums: number[] = [];
const retireAt = new Map<number, number>();
let pitStart = new Map<number, number>(); // ピットレーンからスタートした車 → コースに合流した時刻

// ---- 読み上げ ----
/** 速さごとに、読み上げる実況の大事さの下限（字幕と履歴には全部出す）。等倍は場つなぎ（大事さ 0）まで全部読む */
// 順番待ちで古くなった文は飛ばすので、速い再生でも読める分だけ読む
const minPriority = (s: number) => (s <= 1 ? 0 : s <= 4 ? 1 : s <= 16 ? 2 : 3);
// 実況と解説で声を分ける。日本語の声が 2 つ以上あれば別の声にし、1 つしかなければ高さと速さで分ける
let pbpVoice: SpeechSynthesisVoice | null = null;
let analystVoice: SpeechSynthesisVoice | null = null;
function pickVoice() {
  const vs = speechSynthesis.getVoices().filter((v) => v.lang.replace("_", "-").startsWith("ja"));
  // 高音質の声（拡張・プレミアム）があればそちらを使う
  const rank = (v: SpeechSynthesisVoice) => (/Premium|Enhanced|拡張|プレミアム/.test(v.name) ? 0 : /Kyoko|Otoya|Hattori|O-ren|Google|Nanami|Keita|Ichiro|Haruka|Ayumi/.test(v.name) ? 1 : 2);
  const sorted = [...vs].sort((x, y) => rank(x) - rank(y));
  pbpVoice = sorted[0] ?? null;
  // 解説は、実況と名前の系統が違う声（「Kyoko」と「Kyoko（拡張）」は同じ声なので避ける）
  const family = (v: SpeechSynthesisVoice) => v.name.replace(/\s*[（(].*$/, "").replace(/Premium|Enhanced|拡張|プレミアム/g, "").trim();
  analystVoice = sorted.find((v) => pbpVoice && family(v) !== family(pbpVoice)) ?? null;
}
if ("speechSynthesis" in window) {
  pickVoice();
  speechSynthesis.addEventListener?.("voiceschanged", pickVoice);
} else {
  $("voice").hidden = true;
}
const isAnalyst = (l: Line) => l.speaker === "解説";
/** 字幕と一覧に出す話し手の札 */
const who = (l: Line) => (l.speaker ? `<span class="who ${isAnalyst(l) ? "who-analyst" : "who-pbp"}">${l.speaker}</span>` : "");
/** 場面の大事さで声の速さと高さを変える。短い叫び（「来た！」など）はいちばん高く速く */
function tone(l: Line): { rate: number; pitch: number } {
  const bonus = speed >= 16 ? 0.15 : speed >= 4 ? 0.05 : 0;
  // 解説は落ち着いた声。別の声がなければ、低く少しゆっくりにして実況と聞き分けられるようにする
  if (isAnalyst(l)) return analystVoice ? { rate: 1.0 + bonus, pitch: 0.95 } : { rate: 0.95 + bonus, pitch: 0.7 };
  const shout = l.text.length <= 12 && /[！!]$/.test(l.text);
  const base = shout ? { rate: 1.3, pitch: 1.35 } : l.priority >= 3 ? { rate: 1.2, pitch: 1.2 } : l.priority === 2 ? { rate: 1.15, pitch: 1.1 } : { rate: 1.05, pitch: 1 };
  return { rate: base.rate + bonus, pitch: base.pitch };
}
// 読み上げの順番待ち。ブラウザの speechSynthesis.speaking は、Chrome などで読み終わっても true のまま残ることがあるので使わず、
// 読み終わり（onend）か、文の長さから見積もった時間が過ぎたら次へ進む
const queue: { l: Line; at: number }[] = [];
let current: { l: Line; u: SpeechSynthesisUtterance; timer: number } | null = null;
/** 順番待ちのまま、これより古くなった文は読まない（場面とずれるため）。大事な文は少し長く待つ */
const staleMs = (l: Line) => (l.priority >= 3 ? 15000 : l.priority >= 1 ? 9000 : 5000);
function speak(l: Line) {
  if (!voiceOn || !("speechSynthesis" in window) || l.priority < minPriority(speed)) return;
  // 読んでいる文より大事な文が来たら割り込む（場つなぎ → 出来事、中団 → 首位の交代など）。同じ大事さなら並べる（「叫び→中身」も続けて読む）
  if (current && l.priority > current.l.priority) stopCurrent();
  queue.push({ l, at: performance.now() });
  pump();
}
function pump() {
  if (current || !voiceOn) return;
  const now = performance.now();
  for (let k = queue.length - 1; k >= 0; k--) if (now - queue[k].at > staleMs(queue[k].l)) queue.splice(k, 1);
  if (!queue.length) return;
  // 大事な文を先に。同じ大事さなら古い順
  let pick = 0;
  for (let k = 1; k < queue.length; k++) if (queue[k].l.priority > queue[pick].l.priority) pick = k;
  const { l } = queue.splice(pick, 1)[0];
  const u = new SpeechSynthesisUtterance(l.text);
  u.lang = "ja-JP";
  const v = isAnalyst(l) ? (analystVoice ?? pbpVoice) : pbpVoice;
  if (v) u.voice = v;
  const { rate, pitch } = tone(l);
  u.rate = rate;
  u.pitch = pitch;
  const done = () => {
    if (current?.u !== u) return;
    clearTimeout(current.timer);
    current = null;
    pump();
  };
  u.onend = done;
  u.onerror = done;
  // onend が来ないことがあるので、文の長さから見積もった時間で次へ進む（1 字 0.2 秒 ÷ 速さ ＋ 2 秒）
  const timer = window.setTimeout(done, ((l.text.length * 0.2) / rate + 2) * 1000);
  current = { l, u, timer };
  speechSynthesis.resume(); // バックグラウンドから戻ったときなどに一時停止のままになっていることがある
  speechSynthesis.speak(u);
}
function stopCurrent() {
  if (current) clearTimeout(current.timer);
  current = null;
  speechSynthesis.cancel();
}
/** 読み上げを止め、順番待ちも捨てる（シーク・レースの切り替え・一時停止） */
function stopSpeech() {
  queue.length = 0;
  if ("speechSynthesis" in window) stopCurrent();
}
$("voice").addEventListener("click", () => {
  voiceOn = !voiceOn;
  $("voice").setAttribute("aria-pressed", String(voiceOn));
  $("voice").textContent = voiceOn ? "🔊 読み上げ中" : "🔇 読み上げ";
  if (!voiceOn) {
    stopSpeech();
    return;
  }
  // 実況を途切れなく聞けるのは等倍だけなので、読み上げを始めたら等倍にする（速くしたければ、あとで変えられる）
  if (speed > 1) setSpeed(1);
  // 押したときに 1 つ読む（ブラウザの決まりで、最初の読み上げは操作から始める必要がある）
  speak(shown >= 0 ? lines[shown] : { id: "", t: T, lap: 0, priority: 3, eventIds: [], drivers: [], text: "実況を読み上げます" });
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
  const hs = h.get("s");
  if (hs === "beginner" || hs === "kids") setStyleButtons(hs);
  await selectRace(list.find((r) => r.id === h.get("r"))?.id ?? list[0].id, Number(h.get("t")) || undefined);
}

async function selectRace(id: string, t?: number) {
  setPlaying(false);
  stopSpeech();
  for (const b of $("races").querySelectorAll("button")) b.setAttribute("aria-checked", String(b.dataset.id === id));
  $("race-note").textContent = "読み込み中…";
  const json = <T,>(url: string) => fetch(url).then((x) => (x.ok ? (x.json() as Promise<T>) : null)).catch(() => null);
  const [r, c, rc, art] = await Promise.all([
    fetch(`/data/${id}.json`).then((x) => x.json() as Promise<Race>),
    loadCommentary(id, style),
    json<RcFile>(`/data/${id}-rc.json`),
    json<Article>(`/data/${id}-article.json`),
  ]);
  rcItems = rc?.items ?? [];
  article = art;
  race = r;
  ix = indexRace(race);
  cars = decodeCars(race);
  events = detectEvents(race, ix);
  lines = c?.lines ?? [];
  retireAt.clear();
  pitStart = pitLaneStarters(race, cars);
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
  drawRc();
  seekTo(t ?? -10);
}

// ---- 聞く人（標準・はじめて・こども） ----
// 同じ出来事から、言い方だけを変えた実況を前もって作ってある（public/data/<レース>-commentary-<style>.json）
const commentaryCache = new Map<string, Commentary | null>();
async function loadCommentary(id: string, st: Style): Promise<Commentary | null> {
  const key = `${id}:${st}`;
  if (!commentaryCache.has(key)) {
    const url = `/data/${id}-commentary${st === "standard" ? "" : `-${st}`}.json`;
    commentaryCache.set(key, await fetch(url).then((x) => (x.ok ? (x.json() as Promise<Commentary>) : null)).catch(() => null));
  }
  return commentaryCache.get(key)!;
}
function setStyleButtons(st: Style) {
  style = st;
  for (const b of document.querySelectorAll<HTMLElement>(".styles button")) b.setAttribute("aria-checked", String(b.dataset.style === st));
}
document.querySelector(".styles")!.addEventListener("click", async (e) => {
  const b = (e.target as HTMLElement).closest<HTMLElement>("button[data-style]");
  if (!b || b.dataset.style === style) return;
  setStyleButtons(b.dataset.style as Style);
  const c = await loadCommentary(race.id, style);
  lines = c?.lines ?? [];
  stopSpeech();
  drawFeed();
  shown = -1;
  lines.forEach((l, i) => l.t <= T && (shown = i));
  update(false);
});

// ---- 審判（レースコントロール）の連絡 ----
function drawRc() {
  $("rc").innerHTML = rcItems.length
    ? rcItems
        .map((it, i) => {
          const terms = (it.terms ?? []).filter((k) => termText(k));
          return (
            `<li data-i="${i}" data-t="${it.t}" class="${it.minor ? "minor" : ""}" hidden><span class="when">${it.lap}周目 · ${fmtClock(Math.max(0, it.t))}</span>` +
            `<span class="ja">${esc(it.ja ?? it.text)}</span>` +
            (it.ja ? `<span class="en">${esc(it.text)}</span>` : `<span class="en">（訳は照合で合わなかったので、英語のまま出しています）</span>`) +
            terms.map((k) => `<span class="rule"><b>ルール：${esc(k)}</b>${esc(termText(k))}</span>`).join("") +
            `</li>`
          );
        })
        .join("")
    : `<li class="empty">このレースの審判の連絡の訳はまだありません。</li>`;
}
function updateRc() {
  const minor = $<HTMLInputElement>("rc-minor").checked;
  for (const li of $("rc").querySelectorAll<HTMLElement>("li[data-i]")) {
    const it = rcItems[Number(li.dataset.i)];
    li.hidden = it.t > T || (it.minor && !minor);
  }
}
$("rc-minor").addEventListener("change", updateRc);
$("rc").addEventListener("click", (e) => {
  const li = (e.target as HTMLElement).closest<HTMLElement>("li[data-t]");
  if (li) seekTo(Number(li.dataset.t) - 3);
});

// ---- 朝刊 ----
// AI が書いた記事（見出し・リード・本文・戦評）と、データから作った結果の表を、新聞の 1 面のように並べる
const WEEK = "日月火水木金土";
/** 縦書きの中の 1〜2 桁の数字は、縦中横（横に並べて 1 文字分に収める）にする。小数や 3 桁以上はそのまま */
const tcy = (s: string) => esc(s).replace(/(?<![\d.])(\d{1,2})(?![\d.])/g, '<span class="tcy">$1</span>');
function openPaper() {
  const body = $("paper-body");
  if (!article || article.passedAt == null) {
    body.innerHTML = `<p class="paper-none">${article ? "このレースの記事は、照合を通らなかったので出していません。" : "このレースの記事はまだありません。"}</p>`;
  } else {
    const d = new Date(`${race.date}T00:00:00`);
    d.setDate(d.getDate() + 1); // 決勝の翌朝
    const dateText = `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日（${WEEK[d.getDay()]}）`;
    const fin = race.drivers.filter((x) => x.finish != null).sort((a, b) => a.finish! - b.finish!).slice(0, 10);
    const gap = (g: DriverGap) => (typeof g === "number" ? `+${g.toFixed(3)}` : typeof g === "string" ? g : "");
    body.innerHTML =
      `<header class="masthead"><div class="mast-name">AI F1 新報</div><div class="mast-date">${dateText}　朝刊</div></header>` +
      `<div class="mast-note">この紙面は、AI が OpenF1 のデータから書いた架空の新聞です。記事の数字・名前・順位は、コードが集めた事実と照合してあります。</div>` +
      `<article class="front">` +
      `<div class="heads"><h2 class="headline">${tcy(article.headline)}</h2><p class="subhead">${tcy(article.subhead)}</p></div>` +
      `<div class="story"><p class="lead">${tcy(article.lead)}</p>${article.body.map((p) => `<p>${tcy(p)}</p>`).join("")}</div>` +
      `</article>` +
      `<aside class="column"><h3>${esc(article.column.title)}</h3><p class="col-by">解説</p><p>${esc(article.column.text)}</p></aside>` +
      `<section class="results"><h3>${esc(race.title)}　結果</h3><table><thead><tr><th>順位</th><th>ドライバー</th><th>チーム</th><th>タイム差</th></tr></thead><tbody>` +
      fin.map((x) => `<tr><td>${x.finish}</td><td>${esc(jaName(x.code, x.name))}</td><td>${esc(jaTeam(x.team))}</td><td>${x.finish === 1 ? "優勝" : esc(gap(x.gapToLeader))}</td></tr>`).join("") +
      `</tbody></table><p class="res-note">結果の表は AI ではなく、OpenF1 のデータから作っています。</p></section>` +
      `<footer class="paper-foot">記事：${esc(article.model)}（${article.passedAt} 回目の答えで照合を通過）・データ：OpenF1（CC BY-NC-SA 4.0）</footer>`;
  }
  const dlg = $<HTMLDialogElement>("paper");
  dlg.showModal();
  // 縦書きの本文は右から読むので、右端から見せる
  const story = dlg.querySelector<HTMLElement>(".story");
  if (story) story.scrollLeft = story.scrollWidth;
}
type DriverGap = Race["drivers"][number]["gapToLeader"];
$("open-paper").addEventListener("click", openPaper);
$("close-paper").addEventListener("click", () => $<HTMLDialogElement>("paper").close());
$("paper").addEventListener("click", (e) => {
  if (e.target === $("paper")) $<HTMLDialogElement>("paper").close(); // 外側を押したら閉じる
});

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
            `<li data-i="${i}" data-t="${l.t}" class="p${l.priority}" hidden><span class="when">${l.lap}周目 · ${fmtClock(l.t)}</span><span class="text">${who(l)}${esc(l.text)}</span></li>`,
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
  } else queue.length = 0; // 一時停止：読んでいる文は最後まで読み、順番待ちは捨てる
}
$("play").addEventListener("click", () => setPlaying(!playing));
$("skip").addEventListener("click", () => seekTo(Number($("skip").dataset.t)));
document.querySelector(".speeds")!.addEventListener("click", (e) => {
  const b = (e.target as HTMLElement).closest<HTMLElement>("button");
  if (!b?.dataset.speed) return;
  setSpeed(Number(b.dataset.speed));
});
function setSpeed(s: number) {
  speed = s;
  for (const x of document.querySelectorAll<HTMLElement>(".speeds button")) x.setAttribute("aria-checked", String(Number(x.dataset.speed) === s));
}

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
  stopSpeech();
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
  $("caption").innerHTML = cur ? `<span class="when">${cur.lap}周目</span>${who(cur)}${esc(cur.text)}` : "";
  $("caption").classList.toggle("analyst", !!cur && isAnalyst(cur));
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
  // 赤旗の中断中（30 分続くこともある）は、再開の少し前まで飛ばせる
  const resume = f === "RED" ? events.find((e) => e.kind === "resume" && e.t > T) : undefined;
  $("skip").hidden = !resume || resume.t - T < 30;
  if (resume) $("skip").dataset.t = String(resume.t - 15);
  $<HTMLInputElement>("seek").value = String(T);
  drawTower();
  updateRc();
  if (!live || Math.floor(T) % 5 === 0) history.replaceState(null, "", `#r=${race.id}&t=${Math.floor(T)}${style === "standard" ? "" : `&s=${style}`}`);
}

function drawTower() {
  const order = orderAt(ix, T);
  const inPit = new Set(race.pits.filter(([t, , , d]) => T >= t && T <= t + Math.min(60, typeof d === "number" ? d : 25)).map((p) => p[1]));
  // ピットレーンからスタートした車は、コースに合流するまで「PIT」
  for (const [n, join] of pitStart) if (T < join) inPit.add(n);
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
