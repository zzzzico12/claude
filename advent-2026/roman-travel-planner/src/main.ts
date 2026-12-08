import "leaflet/dist/leaflet.css";
import "./style.css";
import { mountAttribution } from "@advent/attribution";
import L from "leaflet";
import { decode } from "../lib/geo.js";
import { adjacency, route, type GraphData, type Step } from "../lib/route.js";
import { sources } from "../lib/sources.js";
import { MODES, type Mode } from "../lib/speeds.js";

const $ = (id: string) => document.getElementById(id)!;
mountAttribution($("attribution"), sources, { lang: "ja" });
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

interface Town {
  id: string;
  /** ラテン語（Pleiades） */
  l: string;
  /** 今の名前（英語） */
  e: string;
  /** 日本語（ローマ時代の名前） */
  j: string;
  /** 今の街の日本語の名前（遺跡・同じ名前なら空） */
  m: string;
  x: number;
  y: number;
  /** 道の点 */
  n: number;
  /** 言語版の数 */
  k: number;
  /** 日本語の解説 */
  d: string;
  /** 英語版 Wikipedia の記事 */
  u: string;
}

// 今の名前：日本語があれば日本語、なければ英語（ローマ時代と同じなら出さない）
const modern = (t: Town) => (t.m && t.m !== t.j ? t.m : t.e && t.e !== t.l && !t.m ? t.e : "");

// ---------- 地図 ----------
const map = L.map("map", { zoomSnap: 0.5, minZoom: 3, maxZoom: 12, preferCanvas: true }).setView([41.9, 12.5], 4.5);
L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
  maxZoom: 12,
  className: "tiles",
  attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors・道：<a href="https://itiner-e.org/">Itiner-e</a>（CC BY 4.0）',
}).addTo(map);
const roadsLayer = L.layerGroup().addTo(map);
const townLayer = L.layerGroup().addTo(map);
const routeLayer = L.layerGroup().addTo(map);

let g: GraphData;
let towns: Town[] = [];
const townAt = new Map<number, Town>();
const adjCache = new Map<boolean, [number, number][][]>();
const adj = (ship: boolean) => {
  if (!adjCache.has(ship)) adjCache.set(ship, adjacency(g, ship));
  return adjCache.get(ship)!;
};

// ---------- 入力：街の候補 ----------
const norm = (s: string) =>
  s
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[・\s\-（）()]/g, "");
let sel: { from: Town | null; to: Town | null } = { from: null, to: null };
/** 名前で街を探す（日本語・今の名前・ラテン語・英語。同じ名前 → 前方一致 → 部分一致、大きい街から） */
function search(text: string, n = 8) {
  const q = norm(text);
  if (!q) return [];
  return towns
    .map((t) => {
      const names = [t.j, t.m, t.l, t.e].filter(Boolean).map(norm);
      const score = names.some((x) => x === q) ? 0 : names.some((x) => x.startsWith(q)) ? 1 : names.some((x) => x.includes(q)) ? 2 : 9;
      return { t, score };
    })
    .filter((x) => x.score < 9)
    .sort((a, b) => a.score - b.score || b.t.k - a.t.k)
    .slice(0, n);
}
/** おおまかな地方（入力欄の一覧を分けるため。経度・緯度の箱で） */
function region(t: Town): string {
  const { x, y } = t;
  if (x < 1.45 && y > 50) return "ブリタンニア";
  if (y < 37.4 && x < 11.6 && !(x < -1 && y > 35.95)) return "北アフリカ";
  if ((x >= 11.6 && x < 32.5 && y < 33.5) || (x >= 25 && x < 32.5 && y < 31.7)) return "北アフリカ";
  if (x < 3.3 && y < (x < -1.5 ? 43.8 : 42.4)) return "ヒスパニア";
  if ((x >= 32.5 && y < 37.5) || x >= 34.8) return "東方（シリア・ユダヤ）";
  if (x >= 26 && y >= 35.8 && y < 41.3) return "小アジア";
  const italy = (x >= 7 && x < 12.7 && y < 46.6 && y > 36.5) || (x >= 12.7 && x < 18.6 && y < 42.2 && y > 36.5) || (x >= 12.7 && x < 14.2 && y < 44) || (x >= 12.7 && x < 13.9 && y > 45.4 && y < 46.6);
  if (italy || (x >= 8 && x < 10 && y > 38.8 && y < 43.1)) return "イタリア";
  if (x < 8.3) return "ガリア";
  if (x >= 19 || (x >= 13.6 && y < 46.6)) return "ギリシア・バルカン";
  return "ゲルマニア・ドナウ";
}
const REGIONS = ["イタリア", "ガリア", "ヒスパニア", "ブリタンニア", "ゲルマニア・ドナウ", "ギリシア・バルカン", "小アジア", "東方（シリア・ユダヤ）", "北アフリカ"];
/** 入力が空のときの一覧：地方ごとに大きな街 */
function overview(): string {
  return REGIONS.map((r) => {
    const top = towns.filter((t) => region(t) === r).sort((a, b) => b.k - a.k).slice(0, 6);
    return `<li class="group" aria-hidden="true">${r}</li>` + top.map((t) => `<li role="option" data-i="${towns.indexOf(t)}"><b>${esc(t.j || t.l)}</b><span>${esc(t.l)}${modern(t) ? `・今の ${esc(modern(t))}` : ""}</span></li>`).join("");
  }).join("");
}
const NOT_FOUND = "ローマ帝国の道の範囲（ヨーロッパ・北アフリカ・西アジア）の街だけ選べます。今の名前（ロンドン、パリ、イスタンブール）でも探せます";
function setupInput(which: "from" | "to") {
  const inp = $(which) as HTMLInputElement,
    list = $(`${which}-s`);
  const show = () => {
    if (!norm(inp.value)) {
      // 何も書いていなければ、選べる街の一覧（地方ごとの大きな街）
      list.innerHTML = `<li class="hint" aria-hidden="true">名前を打つと 1,658 の街から探せます。地図の点からも選べます</li>` + overview();
      list.hidden = false;
      return;
    }
    const hits = search(inp.value);
    // 見つからないときは、選べる範囲を書く（日本の街などは道路網の外）
    list.innerHTML = hits.length
      ? hits.map(({ t }, i) => `<li role="option" data-i="${towns.indexOf(t)}" class="${i === 0 ? "act" : ""}"><b>${esc(t.j || t.l)}</b><span>${esc(t.l)}${modern(t) ? `・今の ${esc(modern(t))}` : ""}</span></li>`).join("")
      : `<li class="none">「${esc(inp.value.trim())}」は見つかりません。${NOT_FOUND}</li>`;
    list.hidden = false;
  };
  const choose = (t: Town) => {
    sel[which] = t;
    inp.value = t.j || t.l;
    list.hidden = true;
    changed();
  };
  inp.addEventListener("input", () => {
    sel[which] = null;
    show();
    changed();
  });
  inp.addEventListener("focus", show);
  inp.addEventListener("blur", () => setTimeout(() => (list.hidden = true), 150));
  inp.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      // 候補が出ていれば選ぶ。出ていなければ計画する
      const li = list.hidden || !norm(inp.value) ? null : list.querySelector<HTMLElement>("li[data-i]");
      if (li) choose(towns[Number(li.dataset.i)]);
      else plan();
    }
  });
  list.addEventListener("mousedown", (e) => {
    const li = (e.target as HTMLElement).closest("li");
    if (li?.dataset.i) choose(towns[Number(li.dataset.i)]);
  });
}
setupInput("from");
setupInput("to");
$("swap").addEventListener("click", () => {
  sel = { from: sel.to, to: sel.from };
  ($("from") as HTMLInputElement).value = sel.from ? sel.from.j || sel.from.l : "";
  ($("to") as HTMLInputElement).value = sel.to ? sel.to.j || sel.to.l : "";
  changed();
});
// 「計画する」で探す
$("query").addEventListener("submit", (e) => {
  e.preventDefault();
  plan();
});
// 条件を変えたら、ボタンで計画しなおすよう知らせる（前の結果は残す）
let shown = false;
function changed() {
  if (!shown) return;
  $("go").classList.add("stale");
  $("go-msg").textContent = "条件が変わりました。「計画する」で計画しなおします";
}

// ---------- 手段 ----------
let mode: Mode = "walk";
for (const b of document.querySelectorAll<HTMLButtonElement>(".mode"))
  b.addEventListener("click", () => {
    mode = b.dataset.mode as Mode;
    for (const x of document.querySelectorAll<HTMLButtonElement>(".mode")) {
      x.classList.toggle("on", x === b);
      x.setAttribute("aria-checked", String(x === b));
    }
    changed();
  });
$("ship").addEventListener("change", changed);

// ---------- 例 ----------
const EXAMPLES: [string, string][] = [
  ["Roma", "Londinium"],
  ["Roma", "Alexandria"],
  ["Roma", "Byzantium"],
  ["Lugdunum", "Colonia Agrippina"],
  ["Carthago", "Gades"],
  ["Athenae", "Antiochia"],
];
function renderExamples() {
  const find = (n: string) => towns.find((t) => norm(t.l) === norm(n)) ?? towns.find((t) => norm(t.l).startsWith(norm(n)));
  $("examples").innerHTML =
    "例：" +
    EXAMPLES.map(([a, b]) => {
      const x = find(a),
        y = find(b);
      return x && y ? `<button type="button" data-a="${towns.indexOf(x)}" data-b="${towns.indexOf(y)}">${esc(x.j || x.l)} → ${esc(y.j || y.l)}</button>` : "";
    }).join("");
  for (const b of $("examples").querySelectorAll<HTMLButtonElement>("button"))
    b.onclick = () => {
      sel = { from: towns[Number(b.dataset.a)], to: towns[Number(b.dataset.b)] };
      ($("from") as HTMLInputElement).value = sel.from!.j || sel.from!.l;
      ($("to") as HTMLInputElement).value = sel.to!.j || sel.to!.l;
      plan();
    };
}

// ---------- 経路 ----------
const days = (d: number) => (d < 1 ? "1 日以内" : `${Math.ceil(d)} 日`);
const fmtKm = (k: number) => `${Math.round(k).toLocaleString()} km`;
const roadName = (e: number) => {
  const i = g.edges[e][4];
  return i >= 0 ? g.names[i] : "";
};

/** 経路を「区切り」にまとめる：海の 1 航路ごと、陸は続けて */
type Leg = { kind: "land" | "sea"; steps: Step[]; km: number; days: number; startDay: number };
function legs(steps: Step[]): Leg[] {
  const out: Leg[] = [];
  let t = 0;
  for (const s of steps) {
    const last = out.at(-1);
    if (last && last.kind === "land" && s.kind === "land") {
      last.steps.push(s);
      last.km += s.km;
      last.days += s.days;
    } else out.push({ kind: s.kind, steps: [s], km: s.km, days: s.days, startDay: t });
    t += s.days;
  }
  return out;
}

function plan() {
  if (!g) return;
  // 候補から選ばずに書いただけなら、いちばん合う街にする。見つからなければ、選べる範囲を知らせる
  for (const which of ["from", "to"] as const) {
    if (sel[which]) continue;
    const inp = $(which) as HTMLInputElement;
    const hit = search(inp.value, 1)[0];
    if (hit) {
      sel[which] = hit.t;
      inp.value = hit.t.j || hit.t.l;
      $(`${which}-s`).hidden = true;
    } else {
      $("go-msg").textContent = inp.value.trim() ? `「${inp.value.trim()}」は見つかりません。${NOT_FOUND}` : `${which === "from" ? "出発地" : "目的地"}を入れてください`;
      return;
    }
  }
  if (!sel.from || !sel.to) return;
  $("go").classList.remove("stale");
  $("go-msg").textContent = "";
  shown = true;
  // 経路を見やすくするため、選べる街の点は薄く
  townLayer.eachLayer((m) => (m as L.CircleMarker).setStyle({ opacity: 0.25, fillOpacity: 0.2 }));
  if (sel.from === sel.to) {
    $("result").innerHTML = `<p class="warn">出発と目的地が同じです</p>`;
    return;
  }
  const ship = ($("ship") as HTMLInputElement).checked;
  const r = route(g, adj(ship), sel.from.n, sel.to.n, mode);
  routeLayer.clearLayers();
  if (!r) {
    $("result").innerHTML = `<p class="warn">道がつながっていません${ship ? "" : "（海をはさむときは「船も使う」を付けてください）"}</p>`;
    return;
  }
  // 地図：陸の道（赤）、海の道（青の点線）、通る街
  const bounds = L.latLngBounds([]);
  for (const s of r.steps) {
    if (s.kind === "land") {
      const pts = decode(g.geoms[s.edge]).map(([x, y]) => [y, x] as [number, number]);
      L.polyline(pts, { color: "#c2410c", weight: 5, opacity: 0.9, lineCap: "round" }).addTo(routeLayer);
      pts.forEach((p) => bounds.extend(p));
    } else {
      const [a, b, , via = []] = g.lanes[s.edge];
      const p = g.ports[a],
        q = g.ports[b];
      // 岬をまわる経由点も通る。向きが逆なら逆に
      const pts: [number, number][] = [[p.lon, p.lat], ...via, [q.lon, q.lat]].map(([x, y]) => [y, x] as [number, number]);
      if (p.node !== s.from) pts.reverse();
      L.polyline(pts, { color: "#1d6fa5", weight: 4, opacity: 0.9, dashArray: "2 9", lineCap: "round" }).addTo(routeLayer);
      pts.forEach((x) => bounds.extend(x));
    }
  }
  // 通る街（何日目に着くか）
  let t = 0;
  const passed: { town: Town; day: number }[] = [{ town: sel.from, day: 0 }];
  for (const s of r.steps) {
    t += s.days;
    const tw = townAt.get(s.to);
    if (tw && tw !== sel.from && !passed.some((p) => p.town === tw)) passed.push({ town: tw, day: t });
  }
  if (passed.at(-1)!.town !== sel.to) passed.push({ town: sel.to, day: r.days });
  for (const [i, p] of passed.entries()) {
    const end = i === 0 || i === passed.length - 1;
    L.circleMarker([p.town.y, p.town.x], { radius: end ? 8 : 4, color: "#fff", weight: 2, fillColor: end ? "#7c2d12" : "#f59e0b", fillOpacity: 1 })
      .bindTooltip(`${esc(p.town.j || p.town.l)}（${Math.ceil(p.day) || 0} 日目）`)
      .addTo(routeLayer);
  }
  map.flyToBounds(bounds.pad(0.15), { duration: 0.8 });

  // ほかの手段の日数（くらべる）
  const other = (Object.keys(MODES) as Mode[]).map((m) => {
    const x = route(g, adj(ship), sel.from!.n, sel.to!.n, m);
    return { m, d: x?.days ?? Infinity };
  });
  const straight = (() => {
    const r0 = Math.PI / 180;
    const h = Math.sin(((sel.to!.y - sel.from!.y) * r0) / 2) ** 2 + Math.cos(sel.from!.y * r0) * Math.cos(sel.to!.y * r0) * Math.sin(((sel.to!.x - sel.from!.x) * r0) / 2) ** 2;
    return 2 * 6371 * Math.asin(Math.sqrt(h));
  })();

  const ls = legs(r.steps);
  const seaKm = ls.filter((l) => l.kind === "sea").reduce((s, l) => s + l.km, 0);
  const landDays = ls.filter((l) => l.kind === "land").reduce((s, l) => s + l.days, 0);
  const seaDaysSum = r.days - landDays;
  // 陸の手段で日数がほとんど変わらないとき（ほぼ船の旅）は、わけを書く
  const finite = other.filter((o) => Number.isFinite(o.d)).map((o) => o.d);
  const flat = finite.length > 1 && Math.max(...finite) - Math.min(...finite) < 1.5;
  const html = ls
    .map((l) => {
      if (l.kind === "sea") {
        // 航路の向きと逆に進むときは入れ替える
        let [a, b] = g.lanes[l.steps[0].edge];
        if (g.ports[a].node !== l.steps[0].from) [a, b] = [b, a];
        return `<li class="leg sea"><span class="day">${Math.floor(l.startDay) + 1} 日目</span><div><b>船</b> ${esc(g.ports[a].ja)} → ${esc(g.ports[b].ja)}<small>${fmtKm(l.km)}・${l.days.toFixed(1)} 日（港で待つ 1 日を含む）</small></div></li>`;
      }
      // 陸：通る道の名前（つづけて同じものは 1 つに）
      const roads: string[] = [];
      for (const s of l.steps) {
        const n = roadName(s.edge);
        if (n && roads.at(-1) !== n) roads.push(n);
      }
      const itin = l.steps.some((s) => g.edges[s.edge][5] & 1) ? `<span class="tag">アントニヌスの旅程表</span>` : "";
      return `<li class="leg land"><span class="day">${Math.floor(l.startDay) + 1} 日目〜</span><div><b>${MODES[mode].label}</b> ${fmtKm(l.km)}・${l.days.toFixed(1)} 日 ${itin}<small>${roads.slice(0, 8).map(esc).join(" → ")}${roads.length > 8 ? " …" : ""}</small></div></li>`;
    })
    .join("");
  const stops = passed
    .map(
      (p, i) => `<li class="town ${i === 0 || i === passed.length - 1 ? "end" : ""}">
        <span class="day">${i === 0 ? "出発" : `${Math.ceil(p.day)} 日目`}</span>
        <div><b>${esc(p.town.j || p.town.l)}</b> <i>${esc(p.town.l)}${modern(p.town) ? `（今の ${esc(modern(p.town))}）` : ""}</i>
        ${p.town.d ? `<p>${esc(p.town.d)}</p>` : ""}
        ${p.town.u ? `<a href="https://en.wikipedia.org/wiki/${encodeURIComponent(p.town.u)}" target="_blank" rel="noopener">Wikipedia</a>` : ""}</div>
      </li>`,
    )
    .join("");
  $("result").innerHTML = `
    <div class="summary">
      <p class="sum-route">${esc(sel.from.j || sel.from.l)} → ${esc(sel.to.j || sel.to.l)}</p>
      <p class="sum-days"><b>${days(r.days)}</b><span>${MODES[mode].label}${seaKm ? "＋船" : ""}・${fmtKm(r.km)}${seaKm ? `（うち海 ${fmtKm(seaKm)}）` : ""}</span></p>
      ${seaKm ? `<p class="sum-split"><span class="land">${MODES[mode].label} ${landDays.toFixed(1)} 日</span><span class="sea">船 ${seaDaysSum.toFixed(1)} 日</span></p>` : ""}
      <div class="compare">${other.map((o) => `<span class="${o.m === mode ? "on" : ""}">${MODES[o.m].label} ${Number.isFinite(o.d) ? days(o.d) : "―"}</span>`).join("")}<span class="muted">まっすぐ ${fmtKm(straight)}</span></div>
      ${flat && seaKm ? `<p class="note">この経路はほとんど船の旅なので、陸の手段を変えても日数はあまり変わりません。「船も使う」を外すと、陸だけの日数をくらべられます。</p>` : ""}
      ${ship && seaKm ? `<p class="small muted">船は春〜秋（4〜10 月）の航海の季節の速さ。11〜3 月は地中海の航海はほぼ止まった（mare clausum）</p>` : ""}
    </div>
    <h3>行き方</h3><ol class="legs">${html}</ol>
    <h3>途中の街 <small>${passed.length} か所</small></h3><ol class="towns">${stops}</ol>`;
  history.replaceState(null, "", `#${encodeURIComponent(sel.from.l)}/${encodeURIComponent(sel.to.l)}/${mode}${ship ? "" : "/noship"}`);
}

// 地図の吹き出しのボタンで選ぶ
document.addEventListener("click", (e) => {
  const b = (e.target as Element).closest?.<HTMLButtonElement>("button[data-pick]");
  if (!b) return;
  const which = b.dataset.pick as "from" | "to";
  const t = towns[Number(b.dataset.i)];
  sel[which] = t;
  ($(which) as HTMLInputElement).value = t.j || t.l;
  map.closePopup();
  changed();
  if (!shown) $("go-msg").textContent = sel.from && sel.to ? "「計画する」をおしてください" : `${which === "from" ? "目的地" : "出発地"}も選んでください`;
});

// ---------- 読み込み ----------
(async () => {
  const [gr, tw] = await Promise.all([fetch("/data/graph.json").then((r) => r.json()), fetch("/data/towns.json").then((r) => r.json())]);
  g = gr;
  towns = tw;
  for (const t of towns) townAt.set(t.n, t);
  // うすく道路網を描く（主要道だけ）
  const main: [number, number][][] = [];
  g.edges.forEach((e, i) => {
    if (e[7]) main.push(decode(g.geoms[i]).map(([x, y]) => [y, x] as [number, number]));
  });
  L.polyline(main, { color: "#9a6b4b", weight: 1, opacity: 0.45, interactive: false }).addTo(roadsLayer);
  renderExamples();
  // 選べる街の点（大きい街ほど大きく）。クリックで出発・目的地に
  for (const [i, t] of towns.entries()) {
    const big = t.k >= 60;
    L.circleMarker([t.y, t.x], { radius: big ? 4 : 2.5, color: "#7c2d12", weight: big ? 1 : 0, fillColor: big ? "#f59e0b" : "#c2410c", fillOpacity: big ? 0.9 : 0.55 })
      .bindTooltip(esc(t.j || t.l), { direction: "top" })
      .bindPopup(
        `<div class="pick"><b>${esc(t.j || t.l)}</b><small>${esc(t.l)}${modern(t) ? `・今の ${esc(modern(t))}` : ""}</small>` +
          `<button type="button" data-pick="from" data-i="${i}">ここから出発</button><button type="button" data-pick="to" data-i="${i}">ここへ行く</button></div>`,
      )
      .addTo(townLayer);
  }
  // URL から
  const [a, b, m, ns] = location.hash.slice(1).split("/").map(decodeURIComponent);
  const fa = towns.find((t) => t.l === a),
    fb = towns.find((t) => t.l === b);
  if (m && m in MODES) {
    mode = m as Mode;
    for (const x of document.querySelectorAll<HTMLButtonElement>(".mode")) {
      x.classList.toggle("on", x.dataset.mode === mode);
      x.setAttribute("aria-checked", String(x.dataset.mode === mode));
    }
  }
  if (ns === "noship") ($("ship") as HTMLInputElement).checked = false;
  if (fa && fb) {
    sel = { from: fa, to: fb };
    ($("from") as HTMLInputElement).value = fa.j || fa.l;
    ($("to") as HTMLInputElement).value = fb.j || fb.l;
    plan();
  }
})();
