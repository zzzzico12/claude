import type { Source } from "@advent/attribution";

// 出典は画面と README に出す（利用条件は 2026-12-06 に確認）
export const sources: Source[] = [
  {
    name: "古地図：Atlases of New York City（Sanborn・Bromley などの火災保険地図帳の 1 枚ずつ）",
    provider: "The New York Public Library, Lionel Pincus and Princess Firyal Map Division",
    url: "https://digitalcollections.nypl.org/collections/de1dcfb0-c5f6-012f-1dfc-58d385a7bc34",
    license: "パブリックドメイン（米国。NYPL の判断）",
    licenseUrl: "https://www.nypl.org/research/resources/public-domain-collections",
    retrievedAt: "画像はリアルタイム取得（NYPL の IIIF）・一覧は 2026-12-06",
    credit: "The New York Public Library",
    note: "NYPL が「米国ではパブリックドメインと判断した」もの（Rights の表記）だけを使う",
  },
  {
    name: "古地図の位置合わせ（基準点）",
    provider: "Allmaps（NYPL Map Warper から移された位置合わせを含む）",
    url: "https://allmaps.org/",
    license: "CC0 1.0",
    licenseUrl: "https://allmaps.org/terms",
    retrievedAt: "2026-12-06",
  },
  {
    name: "今の地図",
    provider: "OpenStreetMap contributors",
    url: "https://www.openstreetmap.org/copyright",
    license: "ODbL",
    licenseUrl: "https://opendatacommons.org/licenses/odbl/",
    retrievedAt: "リアルタイム取得",
  },
  {
    name: "昔の建物の形（Building Inspector。1890 年代の地図帳からボランティアがなぞった外形）",
    provider: "The New York Public Library（NYC Space/Time Directory）",
    url: "https://spacetime.nypl.org/#data-building-inspector",
    license: "CC0 1.0",
    licenseUrl: "https://creativecommons.org/publicdomain/zero/1.0/",
    retrievedAt: "2026-12-06",
    note: "階数は、同じ場所のサンボーンの地図帳の書き込みを AI（Claude）が読んだもの。4 か所（半径 300 m）だけ",
  },
  {
    name: "今の建物の外形・高さ・建った年（Building Footprints）",
    provider: "NYC Office of Technology and Innovation（NYC Open Data）",
    url: "https://data.cityofnewyork.us/d/5zhs-2jue",
    license: "NYC Open Data 利用規約（制限なし）",
    licenseUrl: "https://opendata.cityofnewyork.us/overview/#termsofuse",
    retrievedAt: "リアルタイム取得（立体で見るたびに）",
  },
  {
    name: "近くの記事（英語版の座標つき記事の冒頭）",
    provider: "Wikipedia",
    url: "https://en.wikipedia.org/",
    license: "CC BY-SA 4.0",
    licenseUrl: "https://creativecommons.org/licenses/by-sa/4.0/",
    retrievedAt: "リアルタイム取得（語るたびに）",
    note: "AI の語りは記事をもとにした要約。各文に記事の英文の引用とリンクを付ける",
  },
  {
    name: "できた年・なくなった年（P571・P1619・P576）",
    provider: "Wikidata",
    url: "https://www.wikidata.org/",
    license: "CC0 1.0",
    licenseUrl: "https://creativecommons.org/publicdomain/zero/1.0/",
    retrievedAt: "リアルタイム取得",
  },
];

/** 評価だけに使ったデータ（README・記事用） */
export const evalSources: Source[] = [
  {
    name: "建物の階数（MapPLUTO の NumFloors）",
    provider: "NYC Department of City Planning（NYC Open Data）",
    url: "https://data.cityofnewyork.us/d/64uk-42ks",
    license: "NYC Open Data 利用規約（制限なし）",
    licenseUrl: "https://opendata.cityofnewyork.us/overview/#termsofuse",
    retrievedAt: "2026-12-06",
  },
];
