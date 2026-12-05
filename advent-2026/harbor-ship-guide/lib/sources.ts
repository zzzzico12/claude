import type { Source } from "@advent/attribution";

// 出典は画面と README に出す（利用条件は 2026-12-05 に確認）
export const sources: Source[] = [
  {
    name: "船の位置と情報（AIS）・入港の届け出（Portnet）・港の表（SafeSeaNet）",
    provider: "Fintraffic / Digitraffic（海の API）",
    url: "https://www.digitraffic.fi/en/marine-traffic/",
    license: "CC BY 4.0",
    licenseUrl: "https://creativecommons.org/licenses/by/4.0/",
    retrievedAt: "リアルタイム取得（30秒ごと）。港の表は 2026-12-05",
    credit: "Source: Fintraffic / digitraffic.fi, license CC 4.0 BY。港の名前は日本語にし、行き先の文字を港のコードに直した",
  },
  { name: "港の日本語の名前", provider: "Wikidata（UN/LOCODE：P1937）", url: "https://www.wikidata.org/wiki/Property:P1937", license: "CC0", licenseUrl: "https://creativecommons.org/publicdomain/zero/1.0/", retrievedAt: "2026-12-05" },
  { name: "地図", provider: "OpenStreetMap contributors", url: "https://www.openstreetmap.org/copyright", license: "ODbL", licenseUrl: "https://opendatacommons.org/licenses/odbl/", retrievedAt: "リアルタイム取得" },
];
