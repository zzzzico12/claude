import type { Source } from "@advent/attribution";

// 出典は画面と README に出す（利用条件は 2026-12-06 に確認）
export const sources: Source[] = [
  {
    name: "有名な名画の寸法・作者・所蔵（P2048 高さ・P2049 幅・P170・P195）",
    provider: "Wikidata",
    url: "https://www.wikidata.org/",
    license: "CC0",
    licenseUrl: "https://creativecommons.org/publicdomain/zero/1.0/",
    retrievedAt: "2026-12-06",
  },
  {
    name: "有名な名画の画像",
    provider: "Wikimedia Commons",
    url: "https://commons.wikimedia.org/",
    license: "パブリックドメイン（作者が 1955 年までに亡くなった作品の、平面の複製）",
    licenseUrl: "https://commons.wikimedia.org/wiki/Commons:Reuse_of_PD-Art_photographs",
    retrievedAt: "2026-12-06",
    note: "作品ごとに Commons のページへのリンクを出す",
  },
  { name: "作品の画像と寸法", provider: "シカゴ美術館 API・IIIF", url: "https://api.artic.edu/docs/", license: "CC0（パブリックドメインの作品だけ）", licenseUrl: "https://www.artic.edu/open-access/open-access-images", retrievedAt: "2026-12-06" },
  { name: "作品の画像と寸法", provider: "メトロポリタン美術館 Open Access API", url: "https://metmuseum.github.io/", license: "CC0（isPublicDomain のものだけ）", licenseUrl: "https://www.metmuseum.org/policies/image-resources", retrievedAt: "2026-12-06" },
  { name: "作品の画像と寸法", provider: "クリーブランド美術館 Open Access API", url: "https://openaccess-api.clevelandart.org/", license: "CC0", licenseUrl: "https://www.clevelandart.org/open-access", retrievedAt: "2026-12-06" },
  { name: "作品の画像と寸法", provider: "アムステルダム国立美術館 data.rijksmuseum.nl（Linked Art）・IIIF", url: "https://data.rijksmuseum.nl/", license: "データは CC0、画像は Public Domain Mark", licenseUrl: "https://data.rijksmuseum.nl/policy/", retrievedAt: "2026-12-06" },
];
