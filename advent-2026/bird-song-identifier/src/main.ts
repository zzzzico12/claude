import "./style.css";
import "leaflet/dist/leaflet.css";
import { mountAttribution } from "@advent/attribution";
import L from "leaflet";
import gbifExtra from "../lib/gbif-extra.json" with { type: "json" };
import gbifKeys from "../lib/gbif-keys.json" with { type: "json" };
import { occurrences, type Occurrence } from "../lib/gbif.js";
import { bestKept, candidates, type Candidate } from "../lib/result.js";
import { sources } from "../lib/sources.js";
import { classify, decode, loadLabels, loadModel, SEG_S, type Classified } from "./classify.js";

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const fmt = (x: number, d = 0) => x.toLocaleString("ja-JP", { maximumFractionDigits: d });

// ---------- ピクトグラム（線の SVG） ----------
const svg = (d: string, size = 18) => `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const PICTO = {
  file: svg('<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/><path d="M10 16.5a1.5 1.5 0 1 1-1.5-1.5H10v-5l4-1"/>'),
  mic: svg('<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>'),
  stop: svg('<rect x="6" y="6" width="12" height="12" rx="2"/>'),
  pin: svg('<path d="M12 21s-6-5.6-6-11a6 6 0 0 1 12 0c0 5.4-6 11-6 11z"/><circle cx="12" cy="10" r="2.2"/>'),
  spark: svg('<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/>'),
};
$("i-file").innerHTML = PICTO.file;
$("i-mic").innerHTML = PICTO.mic;
$("i-pin").innerHTML = PICTO.pin;

// ---------- 状態 ----------
const state: {
  audio: Float32Array | null;
  name: string;
  lat: number | null;
  lon: number | null;
  placeLabel: string;
  month: number;
} = { audio: null, name: "", lat: null, lon: null, placeLabel: "", month: new Date().getMonth() + 1 };

function ready() {
  ($("go") as HTMLButtonElement).disabled = !state.audio || state.lat == null;
}
function status(text: string, progress?: number) {
  $("status").textContent = text;
  $("progress").hidden = progress == null;
  if (progress != null) ($("progress").firstElementChild as HTMLElement).style.width = `${Math.round(progress * 100)}%`;
}

// ---------- 1. 録音 ----------
async function useAudio(data: ArrayBuffer, name: string, blob: Blob) {
  status("録音を読み込んでいます…");
  try {
    state.audio = await decode(data);
    state.name = name;
    $("clip").hidden = false;
    $("clip-name").textContent = `${name}（${fmt(state.audio.length / 32000, 1)}秒${state.audio.length / 32000 >= 119.9 ? "。はじめの2分だけ使います" : ""}）`;
    ($("player") as HTMLAudioElement).src = URL.createObjectURL(blob);
    drawWave(state.audio, null);
    status("");
  } catch {
    state.audio = null;
    status("この形式の音は読めませんでした。mp3・wav・m4a などで試してください");
  }
  ready();
}

$("file").addEventListener("change", async (e) => {
  const f = (e.target as HTMLInputElement).files?.[0];
  if (!f) return;
  // ファイルの日付から月を入れておく（録音した日に近いことが多い）
  if (f.lastModified) setMonth(new Date(f.lastModified).getMonth() + 1);
  await useAudio(await f.arrayBuffer(), f.name, f);
});

let recorder: MediaRecorder | null = null;
let recTimer: number | undefined;
$("rec").addEventListener("click", async () => {
  if (recorder) {
    recorder.stop();
    return;
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
    const chunks: Blob[] = [];
    recorder = new MediaRecorder(stream);
    recorder.ondataavailable = (e) => chunks.push(e.data);
    recorder.onstop = async () => {
      clearTimeout(recTimer);
      stream.getTracks().forEach((t) => t.stop());
      recorder = null;
      $("i-mic").innerHTML = PICTO.mic;
      $("rec-label").textContent = "マイクで録る";
      const blob = new Blob(chunks, { type: chunks[0]?.type || "audio/webm" });
      setMonth(new Date().getMonth() + 1);
      await useAudio(await blob.arrayBuffer(), "マイクの録音", blob);
    };
    recorder.start();
    $("i-mic").innerHTML = PICTO.stop;
    $("rec-label").textContent = "録音を止める（30秒まで）";
    status("録音しています…");
    recTimer = window.setTimeout(() => recorder?.stop(), 30_000);
  } catch {
    status("マイクを使えませんでした");
  }
});

// 試し：Wikimedia Commons のウグイスの声（CC BY-SA 3.0）
const SAMPLE = "https://upload.wikimedia.org/wikipedia/commons/a/aa/Japanese_nightingale_note01.ogg";
async function loadSample() {
  status("サンプルの録音を読み込んでいます…");
  const res = await fetch(SAMPLE);
  const blob = await res.blob();
  await useAudio(await blob.arrayBuffer(), "ウグイスの声（Wikimedia Commons、CC BY-SA 3.0）", blob);
  // 試しの場所と月：東京・4月（ウグイスがよく鳴く季節）
  setPlace(35.68, 139.69, "東京（試し）");
  map.setView([35.68, 139.69], 7);
  setMonth(4);
}
$("sample").addEventListener("click", () => void loadSample());

/** 波形と、区切りごとにいちばん確からしかった種の色の帯 */
function drawWave(audio: Float32Array, segs: { color: string | null }[] | null) {
  const c = $<HTMLCanvasElement>("wave");
  const w = (c.width = c.clientWidth * devicePixelRatio);
  const h = (c.height = 60 * devicePixelRatio);
  const g = c.getContext("2d")!;
  g.clearRect(0, 0, w, h);
  const band = segs ? 10 * devicePixelRatio : 0;
  if (segs) {
    const sw = w / segs.length;
    segs.forEach((s, i) => {
      g.fillStyle = s.color ?? "rgba(128,128,128,0.18)";
      g.fillRect(i * sw + 1, h - band, sw - 2, band);
    });
  }
  const mid = (h - band) / 2;
  const step = Math.max(1, Math.floor(audio.length / w));
  g.fillStyle = getComputedStyle(document.body).getPropertyValue("--accent") || "#2d7d5a";
  for (let x = 0; x < w; x++) {
    let m = 0;
    for (let k = x * step; k < Math.min(audio.length, (x + 1) * step); k++) m = Math.max(m, Math.abs(audio[k]));
    const hh = Math.max(1, m * mid * 0.95);
    g.fillRect(x, mid - hh, 1, hh * 2);
  }
}

// ---------- 2. 場所と時期 ----------
const map = L.map("map", { worldCopyJump: true }).setView([36.5, 137.5], 4);
L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
  maxZoom: 12,
  attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
}).addTo(map);
let pin: L.CircleMarker | null = null;
let box: L.Rectangle | null = null;
function setPlace(lat: number, lon: number, label: string) {
  state.lat = Math.round(lat * 1000) / 1000;
  state.lon = Math.round((((lon + 540) % 360) - 180) * 1000) / 1000;
  state.placeLabel = label;
  pin?.remove();
  pin = L.circleMarker([state.lat, state.lon], { radius: 7, color: "#1f5fbf", weight: 3, fillColor: "#fff", fillOpacity: 1 }).addTo(map);
  box?.remove();
  box = null;
  $("place").textContent = `${label}（${state.lat}, ${state.lon}）`;
  ready();
}
map.on("click", (e: L.LeafletMouseEvent) => setPlace(e.latlng.lat, e.latlng.lng, "地図で選んだ場所"));
$("geo").innerHTML = `${PICTO.pin}現在地`;
$("geo").addEventListener("click", () =>
  navigator.geolocation?.getCurrentPosition(
    (p) => {
      setPlace(p.coords.latitude, p.coords.longitude, "現在地");
      map.setView([p.coords.latitude, p.coords.longitude], 8);
    },
    () => status("現在地を取得できませんでした"),
  ),
);
$("month").innerHTML = Array.from({ length: 12 }, (_, i) => `<option value="${i + 1}">${i + 1}月</option>`).join("");
function setMonth(m: number) {
  state.month = m;
  ($("month") as HTMLSelectElement).value = String(m);
}
$("month").addEventListener("change", (e) => (state.month = Number((e.target as HTMLSelectElement).value)));
setMonth(state.month);

// ---------- 3. 聞き分ける ----------
const COLORS = ["#2d7d5a", "#3b6fd6", "#c2771b", "#8b4fc0", "#c43d5a", "#2a8f9e"];
let last: { cs: Candidate[]; occ: Occurrence | null; cl: Classified } | null = null;

$("go").addEventListener("click", async () => {
  if (!state.audio || state.lat == null || state.lon == null) return;
  const go = $<HTMLButtonElement>("go");
  go.disabled = true;
  try {
    const [labels, session] = await Promise.all([loadLabels(), loadModel((f) => status(`AI のモデルを読み込んでいます（はじめての時だけ）… ${Math.round(f * 100)}%`, f))]);
    status("GBIF の観察記録を調べています…");
    const occP = occurrences({ lat: state.lat, lon: state.lon, month: state.month }).catch(() => null);
    const cl = await classify(state.audio, session, (f) => status(`3秒ずつ聞いています… ${Math.round(f * 100)}%`, f));
    const occ = await occP;
    const cs = candidates(cl.scores, labels, gbifKeys as Record<string, number>, occ, cl.heard, 20, gbifExtra as Record<string, number[]>);
    last = { cs, occ, cl };
    render(cs, occ, cl);
    status(occ ? "" : "GBIF に聞けなかったので、絞り込みはしていません");
  } catch (err) {
    status((err as Error).message || "うまく動きませんでした");
  } finally {
    go.disabled = false;
  }
});

function render(cs: Candidate[], occ: Occurrence | null, cl: Classified) {
  const kept = cs.filter((c) => c.status === "kept" || c.status === "no-key");
  const out = cs.filter((c) => c.status === "no-record" || c.status === "not-bird");
  const best = bestKept(cs);
  const rawTop = cs[0];
  const name = (c: { ja: string; en: string }) => c.ja || c.en;
  const colorOf = new Map(kept.slice(0, COLORS.length).map((c, i) => [c.ix, COLORS[i]]));

  // 波形の下の帯：区切りごとに、残した候補の中でいちばん確からしかった種の色
  const segs = cl.segments.map((s) => {
    let bestIx = -1,
      bestScore = 0.25;
    for (const c of kept) if (c.heardAt.includes(s.start) && c.score >= bestScore && colorOf.has(c.ix)) {
      bestIx = c.ix;
      bestScore = c.score;
    }
    return { color: bestIx >= 0 ? colorOf.get(bestIx)! : null };
  });
  if (state.audio) drawWave(state.audio, segs);

  // 地図に、GBIF に聞いた範囲を描く
  box?.remove();
  if (occ && state.lat != null && state.lon != null) {
    const dLon = occ.deg / Math.max(0.2, Math.cos((state.lat * Math.PI) / 180));
    box = L.rectangle(
      [
        [state.lat - occ.deg, state.lon - dLon],
        [state.lat + occ.deg, state.lon + dLon],
      ],
      { color: "#2d7d5a", weight: 1.5, fillOpacity: 0.05, dashArray: "4 4" },
    ).addTo(map);
  }

  const changed = rawTop && best && rawTop.ix !== best.ix;
  const heard = (c: Candidate) => (c.heardAt.length ? `${c.heardAt.map((s) => `${s}〜${s + SEG_S}秒`).slice(0, 4).join("・")}${c.heardAt.length > 4 ? " ほか" : ""}` : "");
  const card = (c: Candidate, big = false) => `<li class="cand ${big ? "big" : ""}">
    <span class="dot" style="background:${colorOf.get(c.ix) ?? "transparent"}"></span>
    <div class="cand-main">
      <div class="cand-name"><b>${esc(name(c))}</b><i>${esc(c.sci)}</i>${c.status === "no-key" ? `<span class="tag warn">GBIF と照合できない</span>` : ""}</div>
      <div class="cand-meta">${c.records != null ? `この場所・季節の GBIF の記録 <b>${fmt(c.records)}</b> 件` : ""}${heard(c) ? `<span>聞こえたところ：${heard(c)}</span>` : ""}</div>
    </div>
    <div class="score"><div class="bar"><i style="width:${Math.round(c.score * 100)}%"></i></div><span>${c.score.toFixed(2)}</span></div>
  </li>`;

  const area = occ ? `${state.placeLabel}のまわり（緯度・経度 ±${occ.deg}° ほど）、${occ.months.map((m) => `${m}月`).join("・")}の GBIF の鳥の記録 ${fmt(occ.total)} 件（${fmt(occ.counts.size)} 種）` : "GBIF に聞けなかった";
  $("results").innerHTML = `
    <section class="card verdict">
      <p class="muted small">${esc(state.name)}・${fmt(cl.seconds, 1)}秒を ${cl.segments.length} に区切って聞きました</p>
      ${
        best
          ? `<p class="v-label">いちばん確からしい鳥</p><div class="v-name"><b>${esc(name(best))}</b><i>${esc(best.sci)}</i></div>
             <div class="v-score"><div class="bar big"><i style="width:${Math.round(best.score * 100)}%"></i></div><span>確からしさ ${best.score.toFixed(2)}</span></div>
             ${changed ? `<p class="v-note">絞り込みなしの1位は「${esc(name(rawTop))}」（${rawTop.score.toFixed(2)}）でしたが、${rawTop.status === "not-bird" ? "鳥以外の声と判断されたので" : "この場所・季節には観察記録がないので"}外しました。</p>` : ""}`
          : `<p class="v-name"><b>鳥の声を聞き分けられませんでした</b></p><p class="muted">鳥の声が大きく入った録音で試してください。</p>`
      }
      <div class="ai"><button type="button" class="ai-btn" id="ai-btn">${PICTO.spark}AI に結果を説明してもらう</button><div id="ai-out"></div></div>
    </section>
    ${kept.length ? `<section class="card"><h2>残した候補 <small class="muted">確からしさの高い順</small></h2><ol class="cands">${kept.map((c, i) => card(c, i === 0)).join("")}</ol></section>` : ""}
    ${
      out.length
        ? `<section class="card"><h2>外した候補</h2><ol class="cands out">${out
            .map(
              (c) => `<li class="cand"><span class="dot"></span><div class="cand-main"><div class="cand-name"><b>${esc(name(c))}</b><i>${esc(c.sci)}</i></div>
              <div class="cand-meta"><span class="tag">${c.status === "not-bird" ? `鳥以外（${esc(c.group)}）` : "この場所・季節に記録なし"}</span></div></div>
              <div class="score"><div class="bar"><i style="width:${Math.round(c.score * 100)}%"></i></div><span>${c.score.toFixed(2)}</span></div></li>`,
            )
            .join("")}</ol></section>`
        : ""
    }
    <p class="muted small area">絞り込みに使った範囲：${area}。確からしさ 0.1 以上の種だけを出しています。</p>`;
  $("ai-btn").addEventListener("click", askAi);
}

async function askAi() {
  if (!last) return;
  const btn = $<HTMLButtonElement>("ai-btn");
  btn.disabled = true;
  $("ai-out").innerHTML = `<p class="muted">AI が説明を書いています…</p>`;
  const { cs, cl } = last;
  const facts = {
    month: state.month,
    place: state.placeLabel.slice(0, 60),
    seconds: Math.round(cl.seconds * 10) / 10,
    kept: cs
      .filter((c) => c.status === "kept" || c.status === "no-key")
      .slice(0, 8)
      .map((c) => ({ ja: c.ja || c.en, sci: c.sci, score: c.score, records: c.records, heardSeconds: c.heardAt.slice(0, 60) })),
    excluded: cs
      .filter((c) => c.status === "no-record" || c.status === "not-bird")
      .slice(0, 8)
      .map((c) => ({ ja: c.ja || c.en, sci: c.sci, score: c.score, reason: c.status as "no-record" | "not-bird" })),
  };
  try {
    const res = await fetch("/api/explain", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(facts) });
    const j = await res.json();
    if (!res.ok) throw new Error(j.error);
    $("ai-out").innerHTML =
      j.text
        .split(/\n+/)
        .filter(Boolean)
        .map((p: string) => `<p>${esc(p)}</p>`)
        .join("") +
      `<p class="small ${j.unmatchedNumbers.length ? "warn" : "ok"}">${j.unmatchedNumbers.length ? `照合できなかった数字：${esc(j.unmatchedNumbers.join("、"))}` : "説明の数字は、すべて結果の値と一致"}</p><p class="muted small">AI の説明は全体で1日10回まで（1人3回）</p>`;
  } catch (err) {
    $("ai-out").innerHTML = `<p class="warn">${esc((err as Error).message)}</p>`;
    btn.disabled = false;
  }
}

mountAttribution($("attribution"), sources);
// ?sample=1：試しのウグイスの声で、そのまま聞き分ける（共有用）
if (new URLSearchParams(location.search).get("sample")) void loadSample().then(() => $("go").click());
