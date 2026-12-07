import type { Source } from "@advent/attribution";

// 出典は画面と README に出す（利用条件は 2026-12-07 に確認）
export const sources: Source[] = [
  {
    name: "『The Voyage of the Beagle』（1845 年の第 2 版）の本文",
    provider: "Project Gutenberg（eBook #944）",
    url: "https://www.gutenberg.org/ebooks/944",
    license: "パブリックドメイン",
    licenseUrl: "https://www.gutenberg.org/policy/license.html",
    retrievedAt: "2026-12-07",
    note: "寄港地・日付の抜き出しと日本語の要約は Claude（前もって作った。引用は本文にあるかをコードで照合）",
  },
  {
    name: "ダーウィンが採集した標本の記録（採集者が Darwin のもの）",
    provider: "GBIF.org（ケンブリッジ大学植物標本館・キュー王立植物園・ケンブリッジ大学動物学博物館など 73 のデータセット）",
    url: "https://www.gbif.org/",
    license: "CC0 1.0・CC BY 4.0・CC BY-NC 4.0（記録ごと。画面の標本ごとに表示）",
    licenseUrl: "https://www.gbif.org/terms",
    retrievedAt: "2026-12-07",
    credit: "GBIF.org occurrence data (recordedBy: Darwin)",
    nonCommercial: true,
    note: "一部の記録・画像は CC BY-NC（非商用）。このサイトは広告・課金なし",
  },
  {
    name: "地名の位置",
    provider: "Wikidata（座標）・OpenStreetMap の Nominatim",
    url: "https://www.wikidata.org/",
    license: "CC0 1.0（Wikidata）・ODbL（OpenStreetMap）",
    licenseUrl: "https://www.openstreetmap.org/copyright",
    retrievedAt: "2026-12-07",
  },
  {
    name: "地図",
    provider: "OpenStreetMap contributors",
    url: "https://www.openstreetmap.org/copyright",
    license: "ODbL",
    licenseUrl: "https://opendatacommons.org/licenses/odbl/",
    retrievedAt: "リアルタイム取得",
  },
];
