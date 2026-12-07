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
    name: "昔の写真・絵（撮影地点つき、パブリックドメインで 1950 年より前のもの）",
    provider: "Wikimedia Commons（写真ごとの作者・出典は画面に出す）",
    url: "https://commons.wikimedia.org/",
    license: "パブリックドメイン",
    licenseUrl: "https://commons.wikimedia.org/wiki/Commons:Copyright_tags/Public_domain",
    retrievedAt: "一覧は 2026-12-07・画像はリアルタイム取得",
    note: "肖像・美術館の所蔵品・文書などは、題名と説明から AI（Claude）に分けさせて外した（街・建物を写したものだけ）",
  },
  {
    name: "昔の写真の撮影地点（OldNYC）",
    provider: "OldNYC（Dan Vanderkam ほか）。写真は The New York Public Library",
    url: "https://github.com/danvk/oldnyc",
    license: "Apache-2.0（撮影地点のデータ）",
    licenseUrl: "https://github.com/danvk/oldnyc/blob/master/LICENSE",
    retrievedAt: "2026-12-07",
    note: "NYPL の写真の多くは NYPL が著作権を持つので、画像は出さず、場所の印と NYPL のページへのリンクだけ",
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

