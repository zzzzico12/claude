// 「その国の言葉のメリークリスマス」の形と、文字の照合（scripts/greetings.mts が作り、画面と評価が読む）

export interface Greeting {
  /** 言語の日本語の名前（CLDR） */
  nameJa: string;
  /** 文字（ISO 15924。例：Ethi・Arab・Hans） */
  script: string;
  greeting: string;
  /** ローマ字の読み（ラテン文字の言語は空） */
  roman: string;
  /** AI が自信ありとしたか */
  confident: boolean;
}

export interface GreetingsFile {
  model: string;
  generatedAt: string;
  /** 国（ISO 3166 の 3 文字。Natural Earth のコード）→ 言語コード */
  countries: Record<string, string>;
  languages: Record<string, Greeting>;
  /** 照合で直させた答え（評価用） */
  dropped: { lang: string; greeting: string; reason: string; attempt: number }[];
}

/** CLDR の文字コード → 正規表現の Script の値。簡体字・繁体字は漢字、日本語はかな・漢字、韓国語はハングル・漢字 */
const SCRIPTS: Record<string, string[]> = { Hans: ["Hani"], Hant: ["Hani"], Jpan: ["Hira", "Kana", "Hani"], Kore: ["Hang", "Hani"] };

/** 文の文字（記号・数字・空白を除く）のうち、その言語の文字の割合 */
export function scriptShare(text: string, script: string): number {
  const letters = [...text].filter((c) => /\p{L}|\p{M}/u.test(c) && !/\p{M}/u.test(c));
  if (!letters.length) return 0;
  const res = (SCRIPTS[script] ?? [script]).map((s) => new RegExp(`\\p{Script=${s}}`, "u"));
  // 長音記号「ー」などは、どの文字にも属する（Common）ので数えない
  const counted = letters.filter((c) => !/\p{Script=Zyyy}/u.test(c));
  if (!counted.length) return 0;
  return counted.filter((c) => res.some((r) => r.test(c))).length / counted.length;
}
