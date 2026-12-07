import "./style.css";
import { mountAttribution } from "@advent/attribution";
import { WORKS, type Character, type Work } from "../lib/works.js";
import { sources } from "../lib/sources.js";

const $ = (id: string) => document.getElementById(id) as HTMLElement;
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
mountAttribution($("attribution"), sources, { lang: "ja" });

// 人物の絵（線の絵。似顔絵ではなく、その人物を表す道具）
const ICON: Record<string, string> = {
  // 虫めがね
  holmes: `<svg viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"><circle cx="20" cy="20" r="11"/><path d="M28 28 L40 40"/><path d="M14 17 a7 7 0 0 1 6 -5" stroke-width="2"/></svg>`,
  // ペンと手帳
  watson: `<svg viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="3" stroke-linejoin="round"><rect x="9" y="8" width="22" height="32" rx="2"/><path d="M14 16h12M14 22h12M14 28h7" stroke-width="2"/><path d="M38 10 l4 4 -14 18 -6 2 2 -6 z" stroke-width="2.5"/></svg>`,
  // 警察のバッジ
  lestrade: `<svg viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="3" stroke-linejoin="round"><path d="M24 5 L39 11 V23 C39 33 32 39 24 43 C16 39 9 33 9 23 V11 Z"/><path d="M24 15 l2.6 5.4 5.9.8 -4.3 4.1 1 5.8 -5.2 -2.8 -5.2 2.8 1 -5.8 -4.3 -4.1 5.9 -.8z" stroke-width="2"/></svg>`,
  // 手帳と鉛筆（聞き込み）
  gregson: `<svg viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="3" stroke-linejoin="round"><path d="M24 5 L39 11 V23 C39 33 32 39 24 43 C16 39 9 33 9 23 V11 Z"/><path d="M17 20h14M17 26h14M17 32h9" stroke-width="2.2" stroke-linecap="round"/></svg>`,
  // 実験のフラスコ（病院の化学実験室で引き合わせた）
  // ---- 不思議の国のアリス ----
  // リボン
  alice: `<svg viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="3" stroke-linejoin="round"><path d="M24 22 L8 12 V34 Z M24 22 L40 12 V34 Z"/><circle cx="24" cy="22" r="4" fill="currentColor"/><path d="M22 26 L16 42 M26 26 L32 42" stroke-linecap="round"/></svg>`,
  // 懐中時計
  rabbit: `<svg viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"><circle cx="24" cy="27" r="15"/><path d="M24 4v4M20 4h8M24 27V18M24 27l7 4"/></svg>`,
  // シルクハット
  hatter: `<svg viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="3" stroke-linejoin="round"><path d="M14 36 L16 8 H32 L34 36"/><path d="M6 38 Q24 44 42 38"/><path d="M15.5 26 H32.5" stroke-width="4"/></svg>`,
  // にやにや笑い（口だけ）
  cat: `<svg viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"><path d="M8 20 Q24 40 40 20"/><path d="M8 20 Q24 30 40 20"/><path d="M14 23v4M20 25v5M26 25v5M32 23v4" stroke-width="2"/><path d="M14 10 l3 5 M34 10 l-3 5" /></svg>`,
  // 王冠とハート
  queen: `<svg viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="3" stroke-linejoin="round"><path d="M8 20 L14 30 L24 14 L34 30 L40 20 L37 36 H11 Z"/><path d="M24 30 c-3-3-6 1-3 4 l3 3 3-3 c3-3 0-7-3-4z" fill="currentColor" stroke-width="1.5"/></svg>`,
  // ---- 坊っちゃん ----
  // 天麩羅蕎麦のどんぶり
  botchan: `<svg viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="3" stroke-linejoin="round"><path d="M6 22 H42 Q40 38 24 40 Q8 38 6 22 Z"/><path d="M16 22 Q20 14 28 16 Q34 17 33 22" stroke-width="2.5"/><path d="M30 6 L22 20 M36 7 L27 21" stroke-linecap="round" stroke-width="2"/></svg>`,
  // 手紙
  kiyo: `<svg viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="3" stroke-linejoin="round"><rect x="7" y="12" width="34" height="24" rx="2"/><path d="M7 14 L24 27 L41 14"/></svg>`,
  // 山と風（あだ名）
  yamaarashi: `<svg viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="3" stroke-linejoin="round"><path d="M4 40 L18 16 L26 28 L32 20 L44 40 Z"/><path d="M8 10 h14 M12 6 h18" stroke-linecap="round" stroke-width="2.2"/></svg>`,
  // シャツ
  akashatsu: `<svg viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="3" stroke-linejoin="round"><path d="M17 6 L8 11 L4 21 L11 24 L12 42 H36 L37 24 L44 21 L40 11 L31 6 Q24 12 17 6 Z"/><path d="M24 12 V40" stroke-width="2"/></svg>`,
  // うらなり（唐茄子）
  uranari: `<svg viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="3" stroke-linejoin="round"><path d="M24 14 C12 14 8 24 10 32 C12 40 20 42 24 40 C28 42 36 40 38 32 C40 24 36 14 24 14 Z"/><path d="M24 14 V7 Q28 6 30 9" stroke-linecap="round"/><path d="M24 18 V39" stroke-width="2"/></svg>`,
  stamford: `<svg viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="3" stroke-linejoin="round"><path d="M19 6h10M21 6v12L10 38a3 3 0 0 0 3 4h22a3 3 0 0 0 3-4L27 18V6"/><path d="M15 30h18" stroke-width="2"/></svg>`,
};

interface Citation {
  id: string;
  quote: string;
  ja: string;
  found: boolean;
  where: string;
}
interface Answer {
  known: boolean;
  answer: string;
  citations: Citation[];
  queries: string[];
  retrieved: string[];
  cached?: boolean;
}
interface Msg {
  q: string;
  a?: Answer;
  error?: string;
}

let work: Work = WORKS[0];
let current: Character = work.characters[0];
const logs = new Map<string, Msg[]>(WORKS.flatMap((w) => w.characters.map((c) => [c.key, []] as [string, Msg[]])));

$("works").innerHTML = WORKS.map(
  (w) => `<button type="button" role="tab" data-work="${w.key}" aria-selected="false"><span class="wt">『${esc(w.titleJa)}』</span><span class="wa">${esc(w.authorJa)}・${w.year}${w.lang === "en" ? "・英語の原文" : ""}</span></button>`,
).join("");
$("works").addEventListener("click", (e) => {
  const b = (e.target as HTMLElement).closest<HTMLButtonElement>("button[data-work]");
  const w = b && WORKS.find((x) => x.key === b.dataset.work);
  if (w && w !== work) select(w.characters[0].key);
});
$("cards").addEventListener("click", (e) => {
  const b = (e.target as HTMLElement).closest<HTMLButtonElement>("button[data-key]");
  if (b) select(b.dataset.key!);
});

function select(key: string) {
  const w = WORKS.find((x) => x.characters.some((c) => c.key === key)) ?? WORKS[0];
  if (w !== work || !$("cards").innerHTML) {
    work = w;
    document.querySelectorAll<HTMLButtonElement>("#works button").forEach((b) => {
      const on = b.dataset.work === w.key;
      b.classList.toggle("on", on);
      b.setAttribute("aria-selected", String(on));
    });
    $("book").innerHTML = w.lang === "en" ? `${esc(w.author)}, <i>${esc(w.title)}</i> (${w.year})` : `${esc(w.authorJa)}『${esc(w.title)}』（${w.year}）`;
    $("cards").innerHTML = w.characters
      .map(
        (c) => `<button type="button" class="card-btn" data-key="${c.key}" aria-pressed="false">
    <span class="ic" aria-hidden="true">${ICON[c.key] ?? ""}</span>
    <span class="nm">${esc(c.name)}</span>
    <span class="rl">${esc(c.role)}</span>
  </button>`,
      )
      .join("");
    document.body.dataset.lang = w.lang;
  }
  current = w.characters.find((c) => c.key === key) ?? w.characters[0];
  document.querySelectorAll<HTMLButtonElement>(".card-btn").forEach((b) => {
    const on = b.dataset.key === current.key;
    b.classList.toggle("on", on);
    b.setAttribute("aria-pressed", String(on));
  });
  $("who").innerHTML = `<span class="ic" aria-hidden="true">${ICON[current.key] ?? ""}</span>
    <div><div class="nm">${esc(current.name)}${work.lang === "en" ? ` <span class="en">${esc(current.en)}</span>` : ""}</div>
    <div class="muted small">知っていること：${esc(current.knowsNote)}</div></div>`;
  $("examples").innerHTML = current.examples.map((q) => `<button type="button">${esc(q)}</button>`).join("");
  ($("q") as HTMLInputElement).placeholder = `${current.name}に質問する（例：${current.examples[0]}）`;
  render();
  const u = new URL(location.href);
  u.searchParams.set("c", current.key);
  history.replaceState(null, "", u);
}

$("examples").addEventListener("click", (e) => {
  const b = (e.target as HTMLElement).closest("button");
  if (b) void send(b.textContent ?? "");
});
$("ask").addEventListener("submit", (e) => {
  e.preventDefault();
  const inp = $("q") as HTMLInputElement;
  const q = inp.value.trim();
  if (!q) return;
  inp.value = "";
  void send(q);
});

function render() {
  const msgs = logs.get(current.key)!;
  const hello = `<div class="msg them"><div class="bubble"><div class="by">${esc(current.name)}</div><p>${esc(current.hello)}</p></div></div>`;
  $("log").innerHTML =
    hello +
    msgs
      .map((m) => {
        const me = `<div class="msg me"><div class="bubble"><p>${esc(m.q)}</p></div></div>`;
        if (m.error) return me + `<div class="msg them"><div class="bubble err"><p>${esc(m.error)}</p></div></div>`;
        if (!m.a) return me + `<div class="msg them"><div class="bubble wait"><div class="by">${esc(current.name)}</div><p><span class="dots" aria-label="考えています"><i></i><i></i><i></i></span> 本をめくっています…</p></div></div>`;
        const a = m.a;
        const cites = a.citations.length
          ? `<div class="cites"><div class="cites-h">本文の根拠</div>${a.citations
              .map(
                (c) => `<figure class="cite">
                  <blockquote lang="${work.lang}">${esc(c.quote)}</blockquote>
                  <figcaption>${c.ja ? `<p class="ja">${esc(c.ja)}</p>` : ""}
                  <p class="src">${esc(c.where || c.id)}・${c.found ? `<span class="ok">本文と一致</span>` : `<span class="warn">本文に見つからない引用</span>`}</p></figcaption>
                </figure>`,
              )
              .join("")}</div>`
          : "";
        const tag = a.known ? "" : `<span class="tag">本に書かれていない</span>`;
        const info = `<details class="how"><summary>どう探したか</summary><p>${work.lang === "en" ? "英語の" : ""}検索語：${a.queries.map((q) => `<code>${esc(q)}</code>`).join(" ")}</p><p>渡した本文の断片：${a.retrieved.map(esc).join("、")}${a.cached ? "（同じ質問の答えを使い回しました）" : ""}</p></details>`;
        return (
          me +
          `<div class="msg them"><div class="bubble"><div class="by">${esc(current.name)} ${tag}</div>${a.answer
            .split(/\n+/)
            .map((p) => `<p>${esc(p)}</p>`)
            .join("")}${cites}${info}</div></div>`
        );
      })
      .join("");
  $("log").scrollTop = $("log").scrollHeight;
}

async function send(q: string) {
  const ch = current;
  const msgs = logs.get(ch.key)!;
  const history = msgs.filter((m) => m.a).map((m) => ({ q: m.q, a: m.a!.answer }));
  const m: Msg = { q };
  msgs.push(m);
  ($("send") as HTMLButtonElement).disabled = true;
  render();
  try {
    const res = await fetch("/api/chat", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ character: ch.key, question: q, history }) });
    const j = await res.json();
    if (!res.ok) throw new Error(j.error ?? `エラー ${res.status}`);
    m.a = j;
  } catch (e) {
    m.error = e instanceof Error ? e.message : String(e);
  } finally {
    ($("send") as HTMLButtonElement).disabled = false;
    if (current.key === ch.key) render();
  }
}

select(new URLSearchParams(location.search).get("c") ?? "holmes");
