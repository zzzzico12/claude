// ドライバーのコード → 日本語（カタカナ）の名前。実況の文章と読み上げに使う
// 表にないドライバーは、OpenF1 の名前（英字）をそのまま使う
const JA: Record<string, string> = {
  VER: "フェルスタッペン",
  PER: "ペレス",
  HAM: "ハミルトン",
  RUS: "ラッセル",
  LEC: "ルクレール",
  SAI: "サインツ",
  NOR: "ノリス",
  PIA: "ピアストリ",
  ALO: "アロンソ",
  STR: "ストロール",
  GAS: "ガスリー",
  OCO: "オコン",
  ALB: "アルボン",
  SAR: "サージェント",
  COL: "コラピント",
  TSU: "角田",
  RIC: "リカルド",
  LAW: "ローソン",
  HUL: "ヒュルケンベルグ",
  MAG: "マグヌッセン",
  BOT: "ボッタス",
  ZHO: "周冠宇",
  BEA: "ベアマン",
  DOO: "ドゥーハン",
  ANT: "アントネッリ",
  HAD: "ハジャー",
  BOR: "ボルトレート",
  LIN: "リンドブラッド",
  CAM: "カマラ",
};

export function jaName(code: string, fallback?: string): string {
  return JA[code] ?? fallback ?? code;
}

// チーム名 → 日本語（読み上げ用）
const TEAM_JA: Record<string, string> = {
  Alpine: "アルピーヌ",
  "Aston Martin": "アストンマーティン",
  Audi: "アウディ",
  Cadillac: "キャデラック",
  Ferrari: "フェラーリ",
  "Haas F1 Team": "ハース",
  "Kick Sauber": "ザウバー",
  McLaren: "マクラーレン",
  Mercedes: "メルセデス",
  RB: "RB",
  "Racing Bulls": "レーシングブルズ",
  "Red Bull Racing": "レッドブル",
  Williams: "ウィリアムズ",
};

export function jaTeam(team: string): string {
  return TEAM_JA[team] ?? team;
}
