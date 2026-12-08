import type { Source } from "@advent/attribution";

// 出典は画面と README に出す（利用条件は 2026-12-08 に確認）
export const sources: Source[] = [
  {
    name: "ローマ帝国の道路網（Itiner-e static version 2024）",
    provider: "Itiner-e（de Soto, Pažout, Brughmans ほか）。Scientific Data 12 (2025), doi:10.1038/s41597-025-06140-z",
    url: "https://doi.org/10.5281/zenodo.17122148",
    license: "CC BY 4.0",
    licenseUrl: "https://creativecommons.org/licenses/by/4.0/",
    retrievedAt: "2026-12-08",
    note: "区間をつないでグラフにし、線を間引いた（変更あり）。海の航路は、このアプリで足したもの",
  },
  {
    name: "古代の地名（場所・ラテン語の名前・説明）",
    provider: "Pleiades（ISAW, NYU ほか）",
    url: "https://pleiades.stoa.org/",
    license: "CC BY 3.0",
    licenseUrl: "https://creativecommons.org/licenses/by/3.0/",
    retrievedAt: "2026-12-08",
  },
  {
    name: "街の今の名前・日本語の名前・大きさの目安（言語版の数）",
    provider: "Wikidata",
    url: "https://www.wikidata.org/",
    license: "CC0 1.0",
    licenseUrl: "https://creativecommons.org/publicdomain/zero/1.0/",
    retrievedAt: "2026-12-08",
  },
  {
    name: "街の解説のもと（英語版の記事の冒頭）",
    provider: "Wikipedia",
    url: "https://en.wikipedia.org/",
    license: "CC BY-SA 4.0",
    licenseUrl: "https://creativecommons.org/licenses/by-sa/4.0/",
    retrievedAt: "2026-12-08",
    note: "日本語の解説は Claude が前もって書いたもの（数字は照合）",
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
