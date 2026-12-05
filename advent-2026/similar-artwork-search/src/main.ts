import "./style.css";
import { mountAttribution } from "@advent/attribution";
import { topK, topKTo, type Catalog, type Hit, type ModelName, type Work } from "../lib/search.js";
import { sources } from "../lib/sources.js";
import { embedCanvas, modelMB, shrink } from "./upload.js";

const $ = (id: string) => document.getElementById(id) as HTMLElement;
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
mountAttribution($("attribution"), sources, { lang: "ja" });

// ---------- データ：作品の一覧と、モデルごとのベクトル（int8） ----------
const cat = (await fetch("/data/works.json").then((r) => r.json())) as Catalog;
const vecs: Partial<Record<ModelName, Int8Array>> = {};
async function vectors(m: ModelName): Promise<Int8Array> {
  vecs[m] ??= new Int8Array(await (await fetch(`/data/${m}.bin`)).arrayBuffer());
  return vecs[m]!;
}
const byId = new Map(cat.works.map((w, i) => [w.id, i]));
const nWorks = cat.works.length.toLocaleString();
$("lead").textContent = `自分で描いた絵や撮った写真に似ている名画を、${Object.values(cat.museums)
  .map((m) => m.ja)
  .join("・")}のパブリックドメインの絵 ${nWorks}点から、画像の AI で探します。`;
$("n-works").textContent = nWorks;
$("cta-n").textContent = nWorks;

// ---------- 状態：タブは2つ（自分の絵で探す・名画から選ぶ）。それぞれの絵を覚えておく ----------
type Tab = "up" | "pick";
const params = new URLSearchParams(location.search);
let model: ModelName = params.get("m") === "dino" ? "dino" : "clip";
let tab: Tab = byId.has(params.get("w") ?? "") ? "pick" : "up"; // 名画の URL（?w=）で開いたときは、名画のタブ
let current = byId.get(params.get("w") ?? "") ?? Math.floor(Math.random() * cat.works.length);
let compareWith: number | null = null;
// アップロードした絵。ベクトルはモデルごとに、必要になったときにブラウザの中で作る
// searched：「似ている名画を探す」を押したか（押すまでは探さない。押したあとは、見方を変えるとすぐ探し直す）
let uploaded: { canvas: HTMLCanvasElement; preview: string; jpeg: string; vecs: Partial<Record<ModelName, Int8Array>>; searched: boolean } | null = null;
let renderToken = 0;
const isUp = () => tab === "up";
const sessionReady = new Set<ModelName>(); // 画像の AI を読み込み済みのモデル

const artistName = (w: Work) => w.creators.map((c) => cat.creators[c]?.ja).find(Boolean) ?? w.artist ?? "作者不明";
const movementNames = (w: Work) => w.movements.map((m) => cat.movements[m]?.ja ?? cat.movements[m]?.en).filter(Boolean) as string[];
// シカゴ美術館の画像は直接だと表示できない（api/aic-image.ts）ので、中継する
const img = (w: Work) => {
  const m = w.image.match(/artic\.edu\/iiif\/2\/([0-9a-f-]{36})\//);
  return m ? `/api/aic-image?id=${m[1]}` : w.image;
};
const museum = (w: Work) => cat.museums[w.museum]?.ja ?? w.museum;
const sameArtist = (a: Work, b: Work) => a.creators.some((c) => b.creators.includes(c));
const sameMovement = (a: Work, b: Work) => a.movements.some((m) => b.movements.includes(m));

function info(w: Work): string {
  const mv = movementNames(w);
  return `<p class="title">${esc(w.title ?? "無題")}</p>
    <p class="artist">${esc(artistName(w))}${w.date ? `<span class="muted">・${esc(w.date)}</span>` : ""}</p>
    <p class="small"><span class="tag m-${w.museum}">${esc(museum(w))}</span>${w.url ? ` <a href="${esc(w.url)}" target="_blank" rel="noopener">美術館のページ</a>` : ""}</p>
    ${mv.length ? `<p class="chips">${mv.map((x) => `<span>${esc(x)}</span>`).join("")}</p>` : ""}`;
}

// ---------- 画面の切り替え ----------
function showTab() {
  document.querySelectorAll<HTMLButtonElement>(".tabs button").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.tab === tab)));
  $("drop").hidden = !(isUp() && !uploaded);
  $("view").hidden = isUp() && !uploaded;
  $("choose").hidden = isUp();
  // アップロードした絵には「同じ美術館」がないので、ほかの美術館だけ、は名画のタブだけ
  $("cross-label").hidden = isUp();
}

function setTab(t: Tab) {
  if (t === tab) return;
  tab = t;
  compareWith = null;
  $("compare").hidden = true;
  void render();
}
document.querySelectorAll<HTMLButtonElement>(".tabs button").forEach((b) => (b.onclick = () => setTab(b.dataset.tab as Tab)));

// ---------- 選んだ絵と、似ている作品 ----------
async function render() {
  const token = ++renderToken;
  showTab();
  document.querySelectorAll<HTMLButtonElement>(".seg button").forEach((b) => {
    const on = b.dataset.model === model;
    b.classList.toggle("on", on);
    b.setAttribute("aria-checked", String(on));
  });
  const u = new URL(location.href);
  u.searchParams.set("m", model);
  if (isUp()) u.searchParams.delete("w"); // アップロードした絵は URL にできない
  else u.searchParams.set("w", cat.works[current].id);
  history.replaceState(null, "", u);
  if (isUp() && !uploaded) return;

  const w = isUp() ? null : cat.works[current];
  $("picked").innerHTML = w
    ? `<h2>選んだ名画</h2><img src="${esc(img(w))}" alt="${esc(w.title ?? "")}" loading="eager" />${info(w)}<p class="small"><a href="#choose" id="to-choose">ほかの名画を選ぶ ↓</a></p>`
    : `<h2>あなたの絵</h2><img src="${uploaded!.preview}" alt="アップロードした絵" /><p class="small muted">この絵はブラウザの中だけで調べています。</p><label class="btn small" for="file">別の絵にする</label>`;
  // 自分の絵：ボタンを押すまでは探さない
  const waiting = !w && !uploaded!.searched;
  $("cta").hidden = !waiting;
  if (waiting) {
    $("grid").innerHTML = "";
    $("res-note").textContent = "";
    $("cta-note").textContent = uploaded!.vecs[model] || sessionReady.has(model) ? "" : `初回だけ、画像の AI（${modelMB(model)}MB）を読み込みます。`;
    return;
  }
  const v = await vectors(model);
  let hits: Hit[];
  const t0 = performance.now();
  if (!w) {
    const up = uploaded!;
    let q = up.vecs[model];
    if (!q) {
      $("grid").innerHTML = "";
      $("res-note").innerHTML = `<span id="load-text">画像の AI を準備しています…</span><span class="progress"><i id="bar"></i></span>`;
      try {
        q = await embedCanvas(up.canvas, model, (r) => {
          const bar = document.getElementById("bar");
          if (bar) bar.style.width = `${(r * 100).toFixed(0)}%`;
          const t = document.getElementById("load-text");
          if (t) t.textContent = `画像の AI（${modelMB(model)}MB。初回だけ）を読み込んでいます… ${(r * 100).toFixed(0)}%`;
        });
      } catch (err) {
        if (token === renderToken) $("res-note").innerHTML = `<span class="warn">${esc((err as Error).message || "画像の AI を動かせませんでした")}</span>`;
        return;
      }
      up.vecs[model] = q;
      sessionReady.add(model);
      if (token !== renderToken) return; // 待っているあいだに、別の絵・モデル・タブに変わった
    }
    hits = topKTo(v, cat.dims[model], q, 12);
  } else {
    const cross = ($("cross") as HTMLInputElement).checked;
    hits = topK(v, cat.dims[model], current, 12, cross ? (j) => cat.works[j].museum === w.museum : undefined);
  }
  if (token !== renderToken) return;
  const ms = performance.now() - t0;
  $("res-note").textContent = w ? `${nWorks}点と比べて ${ms < 1 ? "1" : Math.round(ms)}ms` : `${nWorks}点と比べました。1枚押すと、くわしく見比べられます`;
  $("grid").innerHTML = hits
    .map((h, k) => {
      const x = cat.works[h.index];
      const marks = w ? [sameArtist(w, x) ? `<span class="mk a">同じ作家</span>` : "", !sameArtist(w, x) && sameMovement(w, x) ? `<span class="mk s">同じ芸術運動</span>` : ""].join("") : "";
      return `<li><button type="button" data-i="${h.index}" class="${compareWith === h.index ? "on" : ""}">
        <span class="rank">${k + 1}</span>
        <img src="${esc(img(x))}" alt="" loading="lazy" />
        <span class="score" title="コサイン類似度">${(h.score * 100).toFixed(0)}<small>%</small></span>
        <span class="t">${esc(x.title ?? "無題")}</span>
        <span class="a">${esc(artistName(x))}</span>
        <span class="row"><span class="tag m-${x.museum}">${esc(museum(x))}</span>${marks}</span>
      </button></li>`;
    })
    .join("");
}

$("grid").addEventListener("click", (e) => {
  const b = (e.target as HTMLElement).closest<HTMLButtonElement>("button[data-i]");
  if (!b) return;
  compareWith = Number(b.dataset.i);
  $("grid")
    .querySelectorAll("button")
    .forEach((x) => x.classList.toggle("on", x === b));
  showCompare();
});

function showCompare() {
  if (compareWith == null) return;
  const b = cat.works[compareWith];
  $("compare").hidden = false;
  $("ask-upload").hidden = !isUp();
  const first = isUp()
    ? `<figure><figcaption>あなたの絵</figcaption><img src="${uploaded!.preview}" alt="" /></figure>`
    : `<figure><figcaption>選んだ名画</figcaption><img src="${esc(img(cat.works[current]))}" alt="" />${info(cat.works[current])}</figure>`;
  $("pair").innerHTML =
    first + `<figure><figcaption>似ていると出た絵</figcaption><img src="${esc(img(b))}" alt="" />${info(b)}<button type="button" class="btn small" id="pick-this">この名画で探す</button></figure>`;
  $("answer").innerHTML = "";
  $("pick-this").onclick = () => select(compareWith!);
  $("compare").scrollIntoView({ behavior: "smooth", block: "nearest" });
}

$("ask").onclick = async () => {
  if (compareWith == null) return;
  const btn = $("ask") as HTMLButtonElement;
  btn.disabled = true;
  $("answer").innerHTML = `<p class="muted">2枚を見比べています…</p>`;
  try {
    const r = await fetch("/api/explain", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(
        isUp() && uploaded
          ? { upload: { image: uploaded.jpeg, vec: Array.from(uploaded.vecs[model] ?? []) }, b: cat.works[compareWith].id, model }
          : { a: cat.works[current].id, b: cat.works[compareWith].id, model },
      ),
    });
    const j = await r.json();
    if (!r.ok) throw new Error(j.error);
    $("answer").innerHTML =
      j.text
        .split(/\n+/)
        .map((x: string) => `<p>${esc(x)}</p>`)
        .join("") +
      `<p class="small">${j.unmatchedNumbers.length ? `<span class="warn">⚠ 計算した数字と照合できなかった数字：${esc(j.unmatchedNumbers.join(", "))}</span>` : `<span class="ok">✓ 文章の数字は、コードで計算した数字と一致しました</span>`}${j.cached ? `<span class="muted">（前の説明を使い回しました）</span>` : ""}</p>`;
  } catch (err) {
    $("answer").innerHTML = `<p class="warn">${esc((err as Error).message || "説明を作れませんでした")}</p>`;
  } finally {
    btn.disabled = false;
  }
};

/** 名画を選んで探す（名画のタブに移る） */
function select(i: number) {
  current = i;
  tab = "pick";
  compareWith = null;
  $("compare").hidden = true;
  void render();
  window.scrollTo({ top: 0, behavior: "smooth" });
}

document.querySelectorAll<HTMLButtonElement>(".seg button").forEach(
  (b) =>
    (b.onclick = () => {
      model = b.dataset.model as ModelName;
      compareWith = null;
      $("compare").hidden = true;
      void render();
    }),
);
$("cross").addEventListener("change", () => {
  compareWith = null;
  $("compare").hidden = true;
  void render();
});

$("search").onclick = () => {
  if (!uploaded) return;
  uploaded.searched = true;
  void render();
};

// ---------- 名画から選ぶ：題名・作家で探す、おまかせ ----------
const norm = (s: string) => s.normalize("NFKC").toLowerCase();
const haystack = cat.works.map((w) => norm([w.title, w.artist, ...w.creators.map((c) => `${cat.creators[c]?.ja ?? ""} ${cat.creators[c]?.en ?? ""}`)].join(" ")));
function thumbs(list: number[]) {
  $("thumbs").innerHTML = list
    .slice(0, 36)
    .map((i) => {
      const w = cat.works[i];
      return `<li><button type="button" data-i="${i}" title="${esc(`${w.title} / ${artistName(w)}`)}"><img src="${esc(img(w))}" alt="" loading="lazy" /><span>${esc(artistName(w))}</span></button></li>`;
    })
    .join("");
}
function shuffle() {
  const idx = cat.works.map((_, i) => i);
  for (let i = idx.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [idx[i], idx[j]] = [idx[j], idx[i]];
  }
  thumbs(idx);
}
$("q").addEventListener("input", () => {
  const q = norm(($("q") as HTMLInputElement).value.trim());
  if (!q) return shuffle();
  thumbs(haystack.map((h, i) => (h.includes(q) ? i : -1)).filter((i) => i >= 0));
});
$("random").onclick = () => {
  select(Math.floor(Math.random() * cat.works.length));
  shuffle();
};
$("thumbs").addEventListener("click", (e) => {
  const b = (e.target as HTMLElement).closest<HTMLButtonElement>("button[data-i]");
  if (b) select(Number(b.dataset.i));
});
$("picked").addEventListener("click", (e) => {
  if ((e.target as HTMLElement).id !== "to-choose") return;
  e.preventDefault();
  $("choose").scrollIntoView({ behavior: "smooth" });
});

// ---------- 自分の絵で探す：選ぶ・ドラッグ・貼り付け ----------
async function useFile(file: File | null | undefined) {
  if (!file || !file.type.startsWith("image/")) return;
  let bmp: ImageBitmap;
  try {
    bmp = await createImageBitmap(file); // スマホの写真の向き（EXIF）も反映される
  } catch {
    tab = "up";
    uploaded = null;
    void render();
    $("upload-note").innerHTML = `<span class="warn">この画像は読めませんでした。JPEG か PNG で試してください。</span>`;
    return;
  }
  const canvas = shrink(bmp, 400); // 一覧の絵（長い辺 400px）とそろえる
  uploaded = { canvas, preview: canvas.toDataURL("image/jpeg", 0.9), jpeg: shrink(bmp, 512).toDataURL("image/jpeg", 0.85).split(",")[1], vecs: {}, searched: false };
  bmp.close();
  tab = "up";
  compareWith = null;
  $("compare").hidden = true;
  window.scrollTo({ top: 0, behavior: "smooth" });
  void render();
}
$("file").addEventListener("change", (e) => {
  const input = e.target as HTMLInputElement;
  void useFile(input.files?.[0]);
  input.value = ""; // 同じファイルをもう一度選べるように
});
let dragDepth = 0;
addEventListener("dragenter", (e) => {
  if (!e.dataTransfer?.types.includes("Files")) return;
  dragDepth++;
  document.body.classList.add("dragging");
});
addEventListener("dragleave", () => {
  if (--dragDepth <= 0) {
    dragDepth = 0;
    document.body.classList.remove("dragging");
  }
});
addEventListener("dragover", (e) => e.preventDefault());
addEventListener("drop", (e) => {
  e.preventDefault();
  dragDepth = 0;
  document.body.classList.remove("dragging");
  void useFile(e.dataTransfer?.files[0]);
});
addEventListener("paste", (e) => {
  const f = [...(e.clipboardData?.files ?? [])].find((x) => x.type.startsWith("image/"));
  if (f) void useFile(f);
});

shuffle();
void render();
