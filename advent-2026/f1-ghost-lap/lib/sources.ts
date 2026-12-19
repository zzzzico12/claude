import type { Source } from "@advent/attribution";

// 出典は画面と README に出す（利用条件は 2026-12-13 に確認）
export const sources: Source[] = [
  {
    name: "予選の周回タイム・テレメトリ（速度・スロットル・ブレーキ・ギア）・位置・ドライバー",
    provider: "OpenF1（非公式・コミュニティ運営。F1・FIA・FOM とは関係ありません）",
    url: "https://openf1.org/",
    license: "CC BY-NC-SA 4.0",
    licenseUrl: "https://creativecommons.org/licenses/by-nc-sa/4.0/",
    retrievedAt: "2026-12-19",
    nonCommercial: true,
    note: "2023〜2026 年の予選。最速ラップを位置でそろえ、距離 10 m ごとに補間した（変更あり）。このアプリのデータも同じ CC BY-NC-SA 4.0",
  },
  {
    name: "決勝の周回タイム・ピット・結果・レースコントロール（セーフティカー・赤旗）",
    provider: "OpenF1（非公式・コミュニティ運営。F1・FIA・FOM とは関係ありません）",
    url: "https://openf1.org/",
    license: "CC BY-NC-SA 4.0",
    licenseUrl: "https://creativecommons.org/licenses/by-nc-sa/4.0/",
    retrievedAt: "2026-12-19",
    nonCommercial: true,
    note: "各周を終えた時刻・順位を計算した（変更あり）",
  },
  {
    name: "コーナー番号と位置・コース図の向き",
    provider: "MultiViewer の circuits API（非公式。FastF1 も使っているもの）",
    url: "https://api.multiviewer.app/",
    license: "利用条件の明記なし（事前に取得し、番号と位置だけを使う）",
    retrievedAt: "2026-12-19",
    note: "2026 年のマドリード・マレーシアはデータがないので、コーナーを速度の谷から推定した",
  },
  {
    name: "解説の文章",
    provider: "Claude（Anthropic）が、上のデータから計算した数字をもとに生成",
    url: "https://www.anthropic.com/",
    license: "生成した文章。数字は元の計算値と照合している",
    retrievedAt: "リアルタイム生成",
  },
];
