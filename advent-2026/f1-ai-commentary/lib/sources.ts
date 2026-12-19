import type { Source } from "@advent/attribution";

// 出典は画面と README に出す（利用条件は 2026-12-19 に確認）
export const sources: Source[] = [
  {
    name: "決勝の全車の位置・順位・タイム差・周回・ピット・レースコントロール・天気・結果",
    provider: "OpenF1（非公式・コミュニティ運営。F1・FIA・FOM とは関係ありません）",
    url: "https://openf1.org/",
    license: "CC BY-NC-SA 4.0",
    licenseUrl: "https://creativecommons.org/licenses/by-nc-sa/4.0/",
    retrievedAt: "2026-12-19",
    nonCommercial: true,
    note: "位置を 0.5 秒ごとに間引き、出来事（順位の入れ替わり・ピット・SC など）を計算した（変更あり）。このアプリのデータも同じ CC BY-NC-SA 4.0",
  },
  {
    name: "実況の文章",
    provider: "Claude（Anthropic）が、上のデータから見つけた出来事と数字をもとに前もって生成",
    url: "https://www.anthropic.com/",
    license: "—",
    retrievedAt: "前もって生成",
  },
  {
    name: "読み上げの声",
    provider: "見ている人の端末の読み上げ機能（Web Speech API）",
    url: "https://developer.mozilla.org/ja/docs/Web/API/Web_Speech_API",
    license: "—",
    retrievedAt: "—",
    note: "音声ファイルは作っていない。声は端末によって違う",
  },
];
