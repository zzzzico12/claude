// 画面の言語（日本語・英語）。Day09・Day10 と同じ決め方：URL の ?lang= → 前に選んだ言語 → ブラウザの言語
export type Lang = "ja" | "en";
const KEY = "plane-overhead-guide:lang";

function detect(): Lang {
  const q = new URLSearchParams(location.search).get("lang");
  if (q === "ja" || q === "en") return q;
  try {
    const s = localStorage.getItem(KEY);
    if (s === "ja" || s === "en") return s;
  } catch {
    // 保存できない環境ではブラウザの言語で決める
  }
  return navigator.language.toLowerCase().startsWith("ja") ? "ja" : "en";
}
export const lang: Lang = detect();

export function switchLang(to: Lang) {
  try {
    localStorage.setItem(KEY, to);
  } catch {
    // URL で切り替わる
  }
  const u = new URL(location.href);
  u.searchParams.set("lang", to);
  location.href = u.toString();
}

export const fmt = (x: number, digits = 0) => x.toLocaleString(lang === "ja" ? "ja-JP" : "en-US", { maximumFractionDigits: digits });

const ja = {
  title: "頭上の飛行機ガイド",
  lead: "世界中を飛んでいる飛行機を地球儀で。拡大したところは今の位置で、飛んできた道と行き先までの道を線で描きます。",
  switchTo: "English",
  loading: "飛行機を探しています…",
  worldStatus: (n: string, r: string, t: string) => `地球儀全体：${n}機（行き先が分かるのは ${r}機。${t} の位置、3時間ごとに更新）`,
  liveStatus: (n: string) => `青い円の中：${n}機（今の位置、2分ごと）`,
  zoomHint: "拡大すると、そのあたりは今の位置になります",
  liveError: (m: string) => `今の位置を取れませんでした：${m}`,
  legendTrail: "飛んできた道（拡大したところ、16分前から）",
  oldPos: (t: string) => `※ 地球儀全体の位置（${t}）です。今の位置は取れませんでした`,
  legendFuture: "これから行き先まで",
  globeNote: "世界中を飛んでいる飛行機（adsb.lol）。薄い点は地球儀全体の位置（数時間前）、明るい点は拡大したところの今の位置です。点を押すと、その便の出発地から行き先までを太い線で結び、最近飛んできた道を描きます。下の「AI に聞く」で、条件に合う飛行機を金色にできます",
  live: "ライブ",
  refresh: "更新",
  flight: (airline: string, no: string) => `${airline} ${no}便`,
  unknownFlight: "便名なし",
  alt: (m: string) => `高さ ${m} m`,
  speed: (k: string) => `時速 ${k} km`,
  climbing: "上昇中",
  descending: "降下中",
  noRoute: "経路のデータなし",
  weatherAt: (name: string) => `${name}の天気`,
  observed: (t: string) => `${t} 観測`,
  askTitle: "AI に聞く（全部の飛行機から探す）",
  askPlaceholder: "例：19時ごろ羽田を出た飛行機はどれ？",
  askExamples: ["19時ごろ羽田を出た飛行機はどれ？", "A380はどこを飛んでる？", "日本からアメリカへ向かっている飛行機は？", "いちばん高く飛んでいるのは？"],
  askButton: "聞く",
  understood: (s: string) => `理解した条件：${s}`,
  found: (n: string) => `${n}機が見つかりました（金色）`,
  estDep: (t: string) => `推定 ${t} 発`,
  clear: "強調をやめる",
  askLimit: "AI に聞けるのは全体で1日10回まで（1人3回）。探すのはコードで、AI は質問を条件に直すのと、結果の説明だけ。出発時刻は「出発地から来た距離 ÷ 今の速さ」の推定です",
  explaining: "探しています…",
  allMatched: "✓ 文章の数字は、すべてコードで計算した数字と一致しました",
  unmatched: (s: string) => `⚠ 計算した数字と照合できなかった数字：${s}`,
  error: "データを読み込めませんでした。時間をおいて試してください。",
};
type Dict = typeof ja;

const en: Dict = {
  title: "Overhead Plane Guide",
  lead: "Aircraft flying worldwide, on a globe. Zoom in for live positions, with the path each has flown and the way ahead to its destination.",
  switchTo: "日本語",
  loading: "Looking for aircraft…",
  worldStatus: (n, r, t) => `Whole globe: ${n} aircraft (destination known for ${r}; positions at ${t}, updated every 3 hours)`,
  liveStatus: (n) => `Inside the blue circle: ${n} aircraft (live, every 2 minutes)`,
  zoomHint: "Zoom in to see live positions for that area",
  liveError: (m) => `Could not get live positions: ${m}`,
  legendTrail: "Path flown (zoomed-in area, last 16 min)",
  oldPos: (t) => `* Position from the whole-globe snapshot (${t}); live position unavailable`,
  legendFuture: "Ahead to the destination",
  globeNote: "Aircraft flying worldwide (adsb.lol). Dim dots are the whole-globe snapshot (hours old); bright dots are live positions in the zoomed-in area. Tap a dot to connect its origin and destination and draw its recent path. Use “Ask AI” below to highlight matching aircraft in gold",
  live: "LIVE",
  refresh: "Refresh",
  flight: (airline, no) => `${airline} flight ${no}`,
  unknownFlight: "No callsign",
  alt: (m) => `${m} m high`,
  speed: (k) => `${k} km/h`,
  climbing: "climbing",
  descending: "descending",
  noRoute: "No route data",
  weatherAt: (name) => `Weather at ${name}`,
  observed: (t) => `observed ${t}`,
  askTitle: "Ask AI (search all aircraft)",
  askPlaceholder: "e.g. Which planes left Haneda around 7 pm?",
  askExamples: ["Which planes left Haneda around 7 pm?", "Where are the A380s flying?", "Flights from Japan to the US?", "Which plane is flying highest?"],
  askButton: "Ask",
  understood: (s) => `Understood as: ${s}`,
  found: (n) => `${n} aircraft found (in gold)`,
  estDep: (t) => `est. departed ${t}`,
  clear: "Clear highlight",
  askLimit: "AI questions are limited to 10 per day in total (3 per person). Code does the search; AI only turns the question into conditions and explains the result. Departure times are estimates (distance from origin ÷ current speed)",
  explaining: "Searching…",
  allMatched: "✓ Every number matches the numbers calculated by code",
  unmatched: (s) => `⚠ Numbers that could not be matched: ${s}`,
  error: "Could not load the data. Please try again later.",
};

export const t: Dict = lang === "en" ? en : ja;
