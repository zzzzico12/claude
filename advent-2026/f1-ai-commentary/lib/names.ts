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
