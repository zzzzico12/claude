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
  lead: "空を見上げて「あれはどこ行き？」。半径10km の中を飛んでいる飛行機を、低い順に教えます。",
  switchTo: "English",
  locate: "今いる場所で探す",
  locating: "位置を調べています…",
  loading: "飛行機を探しています…",
  presets: "空港の近くで試す",
  presetNames: { haneda: "羽田空港", itami: "伊丹空港", narita: "成田空港", fukuoka: "福岡空港" } as Record<string, string>,
  here: "今いる場所",
  north: "北",
  radarNote: "北が上。外の円が10km。点が大きいほど低い（見えやすい）",
  none: "いま半径10km の中を飛んでいる飛行機は見つかりませんでした。空に見えているのに出てこないときは、OpenSky の受信機が届いていない地域かもしれません（福岡空港の近くでは、試した6回とも出てきませんでした）",
  updated: (t: string, n: number) => `${t} の位置（${n}機）`,
  refresh: "更新",
  flight: (airline: string, no: string) => `${airline} ${no}便`,
  unknownFlight: "便名なし",
  inSky: (dir: string, deg: number) => `${dir}の空・見上げる角度 ${deg}°`,
  alt: (m: string) => `高さ ${m} m`,
  away: (km: string) => `${km} km 先`,
  speed: (k: string) => `時速 ${k} km`,
  climbing: "上昇中",
  descending: "降下中",
  noRoute: "経路のデータなし",
  weatherAt: (name: string) => `${name}の天気`,
  windFrom: (dir: string, ms: string) => `${dir}の風 ${ms} m/s`,
  observed: (t: string) => `${t} 観測`,
  lowest: "いちばん見えやすい",
  explain: "AI に解説してもらう",
  explaining: "考え中…",
  limit: "AI の解説は全体で1日10回まで（1人3回）。答えは、計算した事実だけをもとにします",
  allMatched: "✓ 文章の数字は、すべてコードで計算した数字と一致しました",
  unmatched: (s: string) => `⚠ 計算した数字と照合できなかった数字：${s}`,
  geoDenied: "位置を使えませんでした。下の「空港の近くで試す」からも試せます",
  error: "データを読み込めませんでした。時間をおいて試してください。",
  privacy: "位置は約100m 単位に丸めてサーバーに送り、保存しません",
  types: { L: "飛行機", H: "ヘリコプター", A: "水陸両用機" } as Record<string, string>,
};
type Dict = typeof ja;

const en: Dict = {
  title: "Overhead Plane Guide",
  lead: "Look up and wonder “where is that going?” Lists the aircraft flying within 10 km of you, lowest first.",
  switchTo: "日本語",
  locate: "Use my location",
  locating: "Finding your location…",
  loading: "Looking for aircraft…",
  presets: "Try near an airport",
  presetNames: { haneda: "Haneda", itami: "Itami", narita: "Narita", fukuoka: "Fukuoka" },
  here: "You",
  north: "N",
  radarNote: "North is up. The outer ring is 10 km. Bigger dots are lower (easier to see)",
  none: "No aircraft found within 10 km. If you can see one, the OpenSky receivers may not cover this area (near Fukuoka Airport, none appeared in any of our 6 tries)",
  updated: (t, n) => `Positions at ${t} (${n})`,
  refresh: "Refresh",
  flight: (airline, no) => `${airline} flight ${no}`,
  unknownFlight: "No callsign",
  inSky: (dir, deg) => `${dir} sky, ${deg}° above the horizon`,
  alt: (m) => `${m} m high`,
  away: (km) => `${km} km away`,
  speed: (k) => `${k} km/h`,
  climbing: "climbing",
  descending: "descending",
  noRoute: "No route data",
  weatherAt: (name) => `Weather at ${name}`,
  windFrom: (dir, ms) => `wind from ${dir} ${ms} m/s`,
  observed: (t) => `observed ${t}`,
  lowest: "Easiest to see",
  explain: "Ask AI to explain",
  explaining: "Thinking…",
  limit: "AI explanations are limited to 10 per day in total (3 per person). They use only the facts calculated by code",
  allMatched: "✓ Every number matches the numbers calculated by code",
  unmatched: (s) => `⚠ Numbers that could not be matched: ${s}`,
  geoDenied: "Could not use your location. You can also try near an airport below",
  error: "Could not load the data. Please try again later.",
  privacy: "Your location is rounded to about 100 m before it is sent, and is not stored",
  types: { L: "airplane", H: "helicopter", A: "amphibian" },
};

export const t: Dict = lang === "en" ? en : ja;
