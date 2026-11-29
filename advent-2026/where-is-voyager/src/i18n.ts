// 画面の言語（日本語・英語）。Day09 と同じ決め方：URL の ?lang= → 前に選んだ言語 → ブラウザの言語
export type Lang = "ja" | "en";
const KEY = "where-is-voyager:lang";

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
  title: "ボイジャーは今どこ？",
  lead: "探査機の旅を、打ち上げから今まで3Dで再生します。位置は NASA JPL Horizons のデータです。",
  switchTo: "English",
  play: "再生",
  pause: "一時停止",
  now: "今",
  speed: (y: number) => `1秒で${y}年`,
  scaleLog: "見やすい縮尺",
  scaleReal: "実際の縮尺",
  scaleNote: "見やすい縮尺：太陽からの距離を対数で縮めています（方向は正確）",
  fromEarth: "地球からの距離",
  radio: "電波が届くまで（片道）",
  fromSun: "太陽からの距離",
  heading: "向かっている方向（今）",
  headingValue: (c: string) => `${c}の方向`,
  headingSub: (auYr: string) => `太陽から1年に ${auYr} au ずつ遠ざかる（地球から見た星座。JPL Horizons）`,
  headingToward: (auYr: string) => `太陽に1年に ${auYr} au ずつ近づく（地球から見た星座。JPL Horizons）`,
  headingOnlyNow: "「今」のときだけ出します",
  launched: (d: string) => `${d} 打ち上げ`,
  liveNote: (t: string) => `今の値：JPL Horizons（${t}）`,
  replayNote: "再生中の値：軌道のデータから計算",
  notYet: "まだ打ち上げ前",
  noData: "この日のデータはありません",
  flybys: "近づいた天体",
  flyby: (body: string, km: string) => `${body}に ${km} km`,
  askTitle: "質問する（AI）",
  askPlaceholder: "例：いま電波はどれくらいで届く？",
  askExamples: ["いま電波はどれくらいで届く？", "どの惑星に近づいた？", "どれくらい遠くにいるの？"],
  askButton: "聞く",
  asking: "考え中…",
  askLimit: "AI への質問は全体で1日10回まで。答えは JPL Horizons などから計算した事実だけをもとにします",
  allMatched: "✓ 答えの中の数字は、すべてコードで計算した数字と一致しました",
  unmatched: (s: string) => `⚠ 計算した数字と照合できなかった数字：${s}`,
  sun: "太陽",
  au: "au",
  km: "km",
  error: "データを読み込めませんでした。時間をおいて試してください。",
};
type Dict = typeof ja;

const en: Dict = {
  title: "Where Is Voyager Now?",
  lead: "Replay spacecraft journeys in 3D, from launch to today. Positions from NASA JPL Horizons.",
  switchTo: "日本語",
  play: "Play",
  pause: "Pause",
  now: "Now",
  speed: (y) => `${y} yr/s`,
  scaleLog: "Readable scale",
  scaleReal: "True scale",
  scaleNote: "Readable scale: distance from the Sun is compressed logarithmically (directions are exact)",
  fromEarth: "Distance from Earth",
  radio: "Radio signal time (one way)",
  fromSun: "Distance from the Sun",
  heading: "Heading (now)",
  headingValue: (c) => `Toward ${c}`,
  headingSub: (auYr) => `Moving away from the Sun at ${auYr} au per year (constellation seen from Earth; JPL Horizons)`,
  headingToward: (auYr) => `Moving toward the Sun at ${auYr} au per year (constellation seen from Earth; JPL Horizons)`,
  headingOnlyNow: "Shown only at “Now”",
  launched: (d) => `Launched ${d}`,
  liveNote: (t) => `Current values: JPL Horizons (${t})`,
  replayNote: "Replay values: calculated from the trajectory data",
  notYet: "Not launched yet",
  noData: "No data for this date",
  flybys: "Close approaches",
  flyby: (body, km) => `${body}: ${km} km`,
  askTitle: "Ask (AI)",
  askPlaceholder: "e.g. How long does a radio signal take now?",
  askExamples: ["How long does a radio signal take now?", "Which planets did it pass?", "How far away is it?"],
  askButton: "Ask",
  asking: "Thinking…",
  askLimit: "AI questions are limited to 10 per day in total. Answers use only facts calculated from JPL Horizons and other data",
  allMatched: "✓ Every number in the answer matches the numbers calculated by code",
  unmatched: (s) => `⚠ Numbers that could not be matched to the calculation: ${s}`,
  sun: "Sun",
  au: "au",
  km: "km",
  error: "Could not load the data. Please try again later.",
};

export const t: Dict = lang === "en" ? en : ja;
