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
  lead: "探査機の旅を、打ち上げから今まで3Dで再生し、節目の写真で振り返ります。位置は NASA JPL Horizons のデータです。",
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
  pov: (name: string) => `${name}から見る`,
  povBack: "太陽系の全体に戻る",
  povTitle: (name: string) => `${name}から太陽の方を見ると`,
  povSun: (mag: string, moon: string) => `太陽の明るさ ${mag} 等（満月の約 ${moon} 倍。まぶしい点）`,
  povSep: (deg: string) => `地球は太陽から ${deg}° しか離れて見えない`,
  povNote: "実際の縮尺。地球（青い点）は太陽のすぐそば。1990年にボイジャー1号がこの向きで撮った写真が「ペイル・ブルー・ドット」",
  liveNote: (t: string) => `今の値：JPL Horizons（${t}）`,
  replayNote: "再生中の値：軌道のデータから計算",
  lightDay: "電波の片道が1日（1光日）に",
  auPassed: (au: number) => `太陽から ${au} au に`,
  notYet: "まだ打ち上げ前",
  noData: "この日のデータはありません",
  flybys: "旅の節目",
  journey: (name: string) => `${name}の旅`,
  journeyNote: "カードを押すと、その日に移って写真を大きく出します",
  cardLaunch: "打ち上げ",
  cardFlyby: (body: string) => `${body}に最接近`,
  cardFlybySub: (km: string) => `中心から ${km} km`,
  cardNow: "今",
  cardNowSub: (d: string) => `地球から ${d}`,
  computed: "軌道から計算",
  announced: (who: string) => `${who}の発表`,
  monthOnly: "（日は資料によって違う）",
  viewPage: "元のページで見る",
  whole: "全体を見る",
  guideTitle: "解説",
  guideSections: { overview: "どんな探査機？", journey: "これまでの旅", now: "いま", ahead: "これから" },
  guideLoading: "解説を読み込み中…",
  guideNote: "AI が、JPL Horizons から計算した事実と NASA・JAXA の説明だけをもとに書いた解説です（1日1回更新）",
  askTitle: "質問する（AI）",
  askPlaceholder: "例：いま電波はどれくらいで届く？",
  askExamples: ["いま電波はどれくらいで届く？", "どこに向かっているの？", "いちばん近づいた天体は？"],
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
  lead: "Replay spacecraft journeys in 3D from launch to today, and look back at their milestones in photos. Positions from NASA JPL Horizons.",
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
  pov: (name) => `View from ${name}`,
  povBack: "Back to the whole solar system",
  povTitle: (name) => `Looking back toward the Sun from ${name}`,
  povSun: (mag, moon) => `The Sun shines at magnitude ${mag} (about ${moon}× the full Moon; a dazzling point)`,
  povSep: (deg) => `Earth appears only ${deg}° from the Sun`,
  povNote: "True scale. Earth (blue dot) sits right next to the Sun. In 1990 Voyager 1 took the “Pale Blue Dot” photo looking this way",
  liveNote: (t) => `Current values: JPL Horizons (${t})`,
  replayNote: "Replay values: calculated from the trajectory data",
  lightDay: "One-way radio time reaches 1 day (1 light-day)",
  auPassed: (au) => `Reaches ${au} au from the Sun`,
  notYet: "Not launched yet",
  noData: "No data for this date",
  flybys: "Milestones",
  journey: (name) => `The journey of ${name}`,
  journeyNote: "Click a card to jump to that day and see the photo",
  cardLaunch: "Launch",
  cardFlyby: (body) => `Closest approach to ${body}`,
  cardFlybySub: (km) => `${km} km from the center`,
  cardNow: "Now",
  cardNowSub: (d) => `${d} from Earth`,
  computed: "Calculated from the trajectory",
  announced: (who) => `Announced by ${who}`,
  monthOnly: " (sources differ on the day)",
  viewPage: "View the original page",
  whole: "Whole view",
  guideTitle: "About",
  guideSections: { overview: "What is it?", journey: "The journey so far", now: "Now", ahead: "Ahead" },
  guideLoading: "Loading…",
  guideNote: "Written by AI only from facts calculated from JPL Horizons and NASA's and JAXA's descriptions (updated daily)",
  askTitle: "Ask (AI)",
  askPlaceholder: "e.g. How long does a radio signal take now?",
  askExamples: ["How long does a radio signal take now?", "Where is it heading?", "Which body did it pass closest?"],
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
