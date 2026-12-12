import "./style.css";
import "@google/model-viewer";
import { mountAttribution } from "@advent/attribution";
import { sources } from "../lib/sources.js";

const $ = (id: string) => document.getElementById(id) as HTMLElement;
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
mountAttribution($("attribution"), sources, { lang: "ja" });

interface Work {
  id: string;
  title: string;
  titleEn?: string;
  artist: string | null;
  date: string | null;
  museum: string | null;
  image: string;
  url: string;
  credit?: string;
  heightCm: number;
  widthCm: number;
  dimsFrom: "Wikidata" | "museum-ai";
  dimsText?: string;
  dimsPart?: string;
  famous?: boolean;
  /** Wikidata の高さと幅が入れかわっていたので、画像の縦横で直した */
  swapped?: boolean;
}

const works: Work[] = await (await fetch("/data/works.json")).json();
const MONA = works.find((w) => w.id === "wd-Q12418");

// ---------- 画像の URL ----------
const proxied = (u: string) => `/api/image?u=${encodeURIComponent(u)}`;
/** 一覧の小さい画像 */
function thumb(w: Work): string {
  if (w.image.includes("commons.wikimedia.org")) return w.image.replace(/width=\d+/, "width=320");
  if (w.image.includes("/iiif/")) {
    const u = w.image.replace(/\/full\/[^/]+\//, "/full/320,/");
    return u.includes("artic.edu") ? proxied(u) : u;
  }
  if (w.image.includes("iiif.micr.io")) return w.image.replace(/\/full\/[^/]+\//, "/full/320,/");
  return w.image;
}

// ---------- 一覧と検索 ----------
const norm = (s: string) => s.toLowerCase().normalize("NFKC");
const LIMIT = 200;
function renderGrid() {
  const q = norm(($("q") as HTMLInputElement).value.trim());
  const list = q ? works.filter((w) => norm(`${w.title} ${w.titleEn ?? ""} ${w.artist ?? ""} ${w.museum ?? ""}`).includes(q)) : works.filter((w) => w.famous);
  const famousN = works.filter((w) => w.famous).length;
  $("count").textContent = q
    ? `${list.length} 点${list.length > LIMIT ? `（はじめの ${LIMIT} 点）` : ""}`
    : `有名な名画 ${famousN} 点（ほかに美術館の作品 ${works.length - famousN} 点を探せます）`;
  $("grid").innerHTML = list.length
    ? list
        .slice(0, LIMIT)
        .map(
          (w) => `<button type="button" class="card${w.id === current ? " on" : ""}" role="option" aria-selected="${w.id === current}" data-id="${esc(w.id)}">
      <span class="ph"><img loading="lazy" src="${esc(thumb(w))}" alt="" /></span>
      <span class="tt">${esc(w.title)}</span>
      <span class="sz">${fmt(w.heightCm)} × ${fmt(w.widthCm)} cm</span>
    </button>`,
        )
        .join("")
    : `<p class="muted small empty">見つかりませんでした</p>`;
  $("grid").scrollLeft = 0;
}
let current = "";
$("q").addEventListener("input", renderGrid);
$("grid").addEventListener("click", (e) => {
  const b = (e.target as HTMLElement).closest<HTMLButtonElement>("button[data-id]");
  if (b) void select(b.dataset.id!);
});
// パソコン：左右の送りボタン（一覧の見えている幅の 8 割ずつ）
for (const [id, dir] of [
  ["prev", -1],
  ["next", 1],
] as const)
  $(id).addEventListener("click", () => $("grid").scrollBy({ left: dir * $("grid").clientWidth * 0.8, behavior: "smooth" }));

const fmt = (cm: number) => cm.toFixed(1).replace(/\.0$/, "");

/** くらべの小さな絵（A4・畳・人・額） */
const ICON: Record<string, string> = {
  a4: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 3h9l4 4v14H6z M15 3v4h4" /></svg>`,
  tatami: `<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="6" width="18" height="12" rx="1" /><path d="M3 9h18M3 15h18" /></svg>`,
  person: `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="5" r="2.5" /><path d="M8 22l1.5-9h5L16 22M7 11l5-2 5 2" /></svg>`,
  mona: `<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="3" width="14" height="18" rx="1" /><circle cx="12" cy="10" r="3" /><path d="M7 21c1-4 3-6 5-6s4 2 5 6" /></svg>`,
};

/** 身近なものとのくらべ */
function compare(w: Work): [string, string][] {
  const out: [string, string][] = [];
  const area = (w.heightCm * w.widthCm) / 10_000; // m²
  // A4（29.7 × 21 cm）を縦に置いて何枚分
  out.push(["a4", `A4 の紙を縦に並べると、たて ${(w.heightCm / 29.7).toFixed(1)} 枚・よこ ${(w.widthCm / 21).toFixed(1)} 枚分`]);
  // 畳（182 × 91 cm、1.66 m²）
  if (area >= 0.5) out.push(["tatami", `広さは畳 ${(area / (1.82 * 0.91)).toFixed(1)} 枚分`]);
  // 身長 170 cm の人
  out.push(["person", w.heightCm >= 170 ? `高さは、身長 170 cm の人の ${(w.heightCm / 170).toFixed(1)} 倍` : `高さは、身長 170 cm の人のおよそ ${Math.round((w.heightCm / 170) * 100)}%`]);
  if (MONA && w.id !== MONA.id) {
    const r = area / ((MONA.heightCm * MONA.widthCm) / 10_000);
    out.push(["mona", r >= 1 ? `モナ・リザの ${r.toFixed(r >= 10 ? 0 : 1)} 倍の広さ` : `モナ・リザの ${Math.round(r * 100)}% の広さ`]);
  }
  return out;
}

let token = 0;
async function select(id: string) {
  const w = works.find((x) => x.id === id);
  if (!w) return;
  const my = ++token;
  current = w.id;
  document.querySelectorAll<HTMLButtonElement>("#grid .card").forEach((b) => {
    const on = b.dataset.id === w.id;
    b.classList.toggle("on", on);
    b.setAttribute("aria-selected", String(on));
  });
  $("stage").hidden = false;
  const u = new URL(location.href);
  u.searchParams.set("id", w.id);
  history.replaceState(null, "", u);
  const by = [w.artist, w.date].filter(Boolean).map((s) => esc(String(s))).join("・");
  const dims =
    w.dimsFrom === "Wikidata"
      ? `寸法は Wikidata（<a href="${esc(w.url)}" target="_blank" rel="noopener">${esc(w.url.split("/").pop()!)}</a>）から${w.swapped ? "（Wikidata では高さと幅が入れかわっていたので、画像の縦横に合わせて直しました）" : ""}`
      : `寸法は美術館の文章「<span class="dtext">${esc((w.dimsText ?? "").replace(/\s+/g, " ").slice(0, 160))}</span>」から、絵そのもの（${esc(w.dimsPart || "最初の寸法")}）の数字を AI が抜き出し、コードで検算しました`;
  $("label").innerHTML = `<h2>${esc(w.title)}</h2>
    <p class="by">${by}</p>
    <p class="mu">${esc(w.museum ?? "")}</p>
    <p class="size"><span>高さ</span> <b>${fmt(w.heightCm)}</b> cm <span>× 幅</span> <b>${fmt(w.widthCm)}</b> cm</p>
    <ul class="cmp">${compare(w)
      .map(([k, s]) => `<li class="${k}">${ICON[k]}<span>${esc(s)}</span></li>`)
      .join("")}</ul>
    <p class="muted small">${dims}。額は含みません（3D は厚さ 2 cm の板）。</p>
    <p class="small"><a href="${esc(w.credit ?? w.url)}" target="_blank" rel="noopener">${w.credit ? "画像（Wikimedia Commons）" : "美術館の作品ページ"}</a></p>`;
  $("mv-note").textContent = "3D モデルを読み込んでいます…";
  // 3D モデルはサーバー（/api/glb）で作る。Android の AR（Scene Viewer）は URL のモデルしか開けないため。
  // ブラウザの中の AR（WebXR）は壁の検出がゆれて、絵が近づいたり（大きく見える）消えたりした
  const mv = $("mv") as HTMLElement & { src: string };
  // URL に ? を付けない（model-viewer が ?… を Scene Viewer への指示に混ぜ、Scene Viewer が開けなくなった）
  const b64 = btoa(String.fromCharCode(...new TextEncoder().encode(w.image)))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
  const src = new URL(`/model/${w.widthCm}/${w.heightCm}/${b64}.glb`, location.href).href;
  if (my === token) mv.src = src;
}
$("mv").addEventListener("load", () => {
  if (($("mv-note").textContent ?? "").startsWith("3D モデルを読み込んで")) $("mv-note").textContent = "";
});
$("mv").addEventListener("error", () => {
  $("mv-note").innerHTML = `<span class="warn">3D モデルを読めませんでした。しばらくして試してください。</span>`;
});

// Android：Scene Viewer（Google アプリの AR）を開けなかったときは、model-viewer がもとのページに戻し（#model-viewer-no-ar-fallback）、
// 次にボタンを押すとブラウザの中の AR（WebXR）で開く。何が起きたかと、次にどうなるかを知らせる
addEventListener("hashchange", () => {
  if (location.hash !== "#model-viewer-no-ar-fallback") return;
  $("mv-note").innerHTML =
    `<span class="warn">Android の AR（Google アプリの Scene Viewer）を開けませんでした。</span>もう一度「部屋の壁に実物大で飾る」を押すと、ブラウザの中の AR で開きます（壁の検出がゆれて、絵が動くことがあります）。Google アプリを入れる・更新すると、安定した AR で開けます。`;
});

// AR が使えるか（モデルを読み込んだあとに分かる）
$("mv").addEventListener("load", () => {
  const mv = $("mv") as HTMLElement & { canActivateAR?: boolean };
  if (!mv.canActivateAR) $("mv-note").textContent = "この端末では AR は使えません（Android の Chrome・iPhone の Safari で使えます）。3D は指やマウスで回せます。";
});

renderGrid();
// 開いたときは、URL の作品か、モナ・リザを選んだ状態に
void select(new URLSearchParams(location.search).get("id") ?? MONA?.id ?? works[0].id);
