// 実況の形（scripts/commentary.mts が作り、画面と評価が読む）
export interface CommentLine {
  /** 読む時刻（12/24 0:00 UTC からの分）。配った時刻 */
  t: number;
  /** 地点の添字 */
  stop: number;
  /** 表示用の「いつ・どこ」（例「12/24 22:00 東京」）。コードで作る */
  when: string;
  text: string;
  /** なぜこの地点を選んだか（最初の地点・タイムゾーンの最初・人数が多い・雪など） */
  why: string[];
  /** AI に渡した事実（照合のもと） */
  facts: string;
}

export interface CommentaryFile {
  model: string;
  generatedAt: string;
  speed: number;
  lines: CommentLine[];
  dropped: { stop: number; text: string; reason: string }[];
}

/** 人数の表し方（画面と実況で同じもの。例：1.23億人・4,560万人・8,900人） */
export function people(n: number): string {
  if (n >= 1e8) return `${(n / 1e8).toFixed(2)}億人`;
  if (n >= 1e4) return `${Math.round(n / 1e4).toLocaleString("ja-JP")}万人`;
  return `${Math.round(n).toLocaleString("ja-JP")}人`;
}

/** 天気の言葉：実況が天気を言うなら、事実の天気と合っているか */
const WEATHER_WORDS: [RegExp, RegExp][] = [
  [/雪/, /雪/],
  [/雨/, /雨|雷雨/],
  [/晴/, /晴|快晴/],
  [/くもり|曇/, /くもり/],
  [/霧/, /霧/],
  [/雷/, /雷/],
];

export interface CheckResult {
  ok: boolean;
  numbers: string[];
  names: string[];
  weather: string[];
}

/**
 * 実況の 1 文を、その地点の事実と照合する
 * - 数字は事実の文に出てくる数だけ（「1.23億人」のような丸めた書き方は、丸めの範囲で一致）
 * - ほかの地点の地名・国名は出さない
 * - 天気の言葉（雪・雨・晴れ…）は、事実の天気にあるものだけ
 */
export function checkComment(text: string, factText: string, otherNames: string[], checkNumbers: (t: string, allowed: number[]) => { ok: boolean; unmatched: { raw: string }[] }): CheckResult {
  // 事実の数：桁区切りのカンマ（1,156万）と符号（UTC-1・気温-24度）をそのまま読む。
  // 「1.23億」「1,156万」は数としての値も許す。マイナスは「マイナス24度」と言葉で書くこともあるので、符号を取った値も許す
  const allowed: number[] = [];
  for (const m of factText.matchAll(/(-)?(\d{1,3}(?:,\d{3})+|\d+)(\.\d+)?(億|万)?/g)) {
    const v = Number(m[2].replace(/,/g, "") + (m[3] ?? ""));
    const signed = m[1] ? -v : v;
    allowed.push(signed, v);
    if (m[4]) allowed.push(v * (m[4] === "億" ? 1e8 : 1e4));
  }
  const n = checkNumbers(text.replace(/(\d+):(\d{2})/g, "$1時$2分"), allowed);
  // カタカナの単語の途中に入っているもの（「トナカイ」の「カイ」）は地名として数えない
  const kata = /[ァ-ヶー]/;
  const standalone = (nm: string) =>
    [...text.matchAll(new RegExp(nm.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "g"))].some((m) => {
      const b = text[m.index! - 1] ?? "",
        a = text[m.index! + nm.length] ?? "";
      return !(kata.test(nm[0]) && kata.test(b)) && !(kata.test(nm[nm.length - 1]) && kata.test(a));
    });
  const names = otherNames.filter((nm) => nm.length >= 2 && text.includes(nm) && !factText.includes(nm) && standalone(nm));
  const weather = WEATHER_WORDS.filter(([w, f]) => w.test(text) && !f.test(factText)).map(([w]) => w.source);
  return { ok: n.ok && names.length === 0 && weather.length === 0, numbers: n.unmatched.map((u) => u.raw), names, weather };
}
