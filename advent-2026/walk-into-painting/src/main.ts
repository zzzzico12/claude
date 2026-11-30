import "./style.css";
import { mountAttribution } from "@advent/attribution";
import { sources } from "../lib/sources.js";
import { Viewer } from "./viewer.js";

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

interface Painting {
  id: string;
  ja: string;
  artistJa: string;
  title: string;
  artist: string;
  date: string;
  medium: string;
  museum: string;
  url: string;
  width: number;
  height: number;
  /** 深い層の、絵の外の広さ（scripts/inpaint.py） */
  deep: { padX: number; padY: number };
}

const paintings = (await fetch("/paintings/paintings.json").then((r) => r.json())) as Painting[];
const viewer = new Viewer($("three"));
// ?walk=0.6 で、奥へ進んだところから始める（見せたい場面を URL で共有するため。はじめの1回だけ）
let startWalk = Number(new URLSearchParams(location.search).get("walk")) || 0;
let current: Painting = paintings.find((p) => p.id === new URLSearchParams(location.search).get("p")) ?? paintings[0];
let fullImage: HTMLImageElement | null = null;

// ---------- 作品の一覧 ----------
$("gallery").innerHTML = paintings
  .map((p) => `<button type="button" data-id="${p.id}" class="thumb"><img src="/paintings/${p.id}.jpg" alt="" loading="lazy" /><span><b>${esc(p.ja)}</b><small>${esc(p.artistJa)}</small></span></button>`)
  .join("");
$("gallery")
  .querySelectorAll<HTMLButtonElement>("button")
  .forEach((b) => (b.onclick = () => open(paintings.find((p) => p.id === b.dataset.id)!)));

async function open(p: Painting) {
  current = p;
  history.replaceState(null, "", `?p=${p.id}`);
  $("gallery")
    .querySelectorAll("button")
    .forEach((b) => b.classList.toggle("on", (b as HTMLElement).dataset.id === p.id));
  $("info").innerHTML = `<h2>${esc(p.ja)}</h2><p class="artist">${esc(p.artistJa)}・${esc(p.date)}</p>
    <p class="muted small">${esc(p.title)} / ${esc(p.artist)}${p.medium ? `<br>${esc(p.medium)}` : ""}</p>
    <p class="small"><a href="${p.url}" target="_blank" rel="noopener">${esc(p.museum)}</a>（CC0）</p>`;
  $("crop-wrap").hidden = true;
  $("ai-out").innerHTML = `<p class="muted">絵の中の、気になるところを押してください。</p>`;
  fullImage = null;
  await viewer.load(`/paintings/${p.id}`, p.width, p.height, p.deep);
  if (startWalk > 0) viewer.setWalk(startWalk);
  startWalk = 0;
  const img = new Image();
  img.src = `/paintings/${p.id}.jpg`;
  await img.decode();
  fullImage = img;
}

// ---------- 見え方の操作 ----------
$("walk").addEventListener("input", (e) => (viewer.opts.walk = Number((e.target as HTMLInputElement).value)));
viewer.onWalk = (w) => (($("walk") as HTMLInputElement).value = String(w));
$("strength").addEventListener("change", (e) => {
  viewer.opts.strength = Number((e.target as HTMLInputElement).value);
  viewer.build();
});
$("show-depth").addEventListener("change", (e) => viewer.setShowDepth((e.target as HTMLInputElement).checked));

// スマホの傾き：iPhone は押して許可をもらう必要がある
type DOE = typeof DeviceOrientationEvent & { requestPermission?: () => Promise<string> };
const onTilt = (e: DeviceOrientationEvent) => e.beta != null && e.gamma != null && viewer.tilt(e.beta, e.gamma);
if ("DeviceOrientationEvent" in window && matchMedia("(pointer: coarse)").matches) {
  const DO = DeviceOrientationEvent as DOE;
  if (typeof DO.requestPermission === "function") {
    $("tilt").hidden = false;
    $("tilt").onclick = async () => {
      if ((await DO.requestPermission!()) === "granted") {
        window.addEventListener("deviceorientation", onTilt);
        $("tilt").textContent = "傾きをリセット";
        $("tilt").onclick = () => viewer.resetTilt();
      }
    };
  } else window.addEventListener("deviceorientation", onTilt);
  $("hint").textContent = "スマホを傾けると見回せます。「中へ歩く」で奥へ。絵の中を押すと解説";
}

// ---------- 押したところの解説 ----------
/** 押したところのまわり（絵の短い辺の 30%）を切り出して、224px の JPEG に */
function crop(u: number, v: number): string | null {
  if (!fullImage) return null;
  const W = fullImage.naturalWidth,
    H = fullImage.naturalHeight;
  const size = Math.round(Math.min(W, H) * 0.3);
  const x = Math.min(W - size, Math.max(0, Math.round(u * W - size / 2)));
  const y = Math.min(H - size, Math.max(0, Math.round(v * H - size / 2)));
  const c = $<HTMLCanvasElement>("crop");
  const g = c.getContext("2d")!;
  g.drawImage(fullImage, x, y, size, size, 0, 0, c.width, c.height);
  // 押した点の印
  const mx = ((u * W - x) / size) * c.width,
    my = ((v * H - y) / size) * c.height;
  $("crop-wrap").hidden = false;
  const send = document.createElement("canvas");
  send.width = send.height = 448;
  send.getContext("2d")!.drawImage(fullImage, x, y, size, size, 0, 0, 448, 448);
  g.strokeStyle = "#ffd166";
  g.lineWidth = 3;
  g.beginPath();
  g.arc(mx, my, 10, 0, Math.PI * 2);
  g.stroke();
  lastPoint = { px: Math.round(((u * W - x) / size) * 100), py: Math.round(((v * H - y) / size) * 100) };
  return send.toDataURL("image/jpeg", 0.85).split(",")[1];
}
/** 切り出した画像の中で、押した点の位置（%） */
let lastPoint = { px: 50, py: 50 };

let busy = false;
viewer.onPick = async (u, v) => {
  if (busy) return;
  const image = crop(u, v);
  if (!image) return;
  busy = true;
  $("ai-out").innerHTML = `<p class="muted">AI が見ています…</p>`;
  $("explain").scrollIntoView({ behavior: "smooth", block: "nearest" });
  try {
    const r = await fetch("/api/explain", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ painting: current.id, x: u, y: v, ...lastPoint, image }) });
    const j = await r.json();
    if (!r.ok) throw new Error(j.error);
    $("ai-out").innerHTML =
      j.text
        .split(/\n+/)
        .filter(Boolean)
        .map((p: string) => `<p>${esc(p)}</p>`)
        .join("") + `<p class="small ${j.unmatchedNumbers.length ? "warn" : "ok"}">${j.unmatchedNumbers.length ? `作品のデータと照合できなかった数字：${esc(j.unmatchedNumbers.join("、"))}` : "解説の数字は、作品のデータと一致"}</p>`;
  } catch (err) {
    $("ai-out").innerHTML = `<p class="warn">${esc((err as Error).message || "うまくいきませんでした")}</p>`;
  } finally {
    busy = false;
  }
};

mountAttribution($("attribution"), sources);
await open(current);
