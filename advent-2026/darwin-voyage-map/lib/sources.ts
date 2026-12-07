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
    name: "寄港地の当時の絵（マーテンスのスケッチ・フィッツロイの『航海記』の挿絵・海図など）と今の写真",
    provider: "Wikimedia Commons（当時の絵はパブリックドメイン。今の写真は Wikidata の代表画像で、作者・ライセンスは画像ごとに表示）",
    url: "https://commons.wikimedia.org/wiki/Category:Voyage_of_the_Beagle",
    license: "パブリックドメイン（当時の絵）・CC BY-SA など（今の写真、画像ごと）",
    licenseUrl: "https://commons.wikimedia.org/wiki/Commons:Licensing",
    retrievedAt: "2026-12-07",
    note: "当時の絵は題名・説明の地名で寄港地に割り当て。絵のない寄港地は近く（30 km）の 1880 年より前の絵を探し、その場所を描いたものかを AI に分けさせた",
  },
  {
    name: "このころの世界（1831〜1836 年の出来事）",
    provider: "Wikidata（出来事・国・年月）・英語版 Wikipedia（出来事の記事の冒頭、「1833」「1833 in the United Kingdom」「1833 in science」などの年の記事）",
    url: "https://en.wikipedia.org/wiki/1833",
    license: "CC0 1.0（Wikidata）・CC BY-SA 4.0（Wikipedia）",
    licenseUrl: "https://creativecommons.org/licenses/by-sa/4.0/",
    retrievedAt: "2026-12-08",
    note: "寄港地への割り振りはコード（国・年月）。日本語の見出しと説明は Claude（英文は原文として添え、数字は照合）",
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
