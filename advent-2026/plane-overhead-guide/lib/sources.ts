import type { Source } from "@advent/attribution";

// 出典は画面・README・API の応答にここから出す（利用条件は 2026-11-29 に確認）
export const sources: Source[] = [
  { name: "飛行機の位置", provider: "The OpenSky Network（Schäfer ほか「Bringing Up OpenSky: A Large-scale ADS-B Sensor Network for Research」IPSN 2014）", url: "https://opensky-network.org/", license: "非商用（商用で今の位置を使うときは OpenSky に連絡）。公開する Web ページでは上の論文を引用する", licenseUrl: "https://openskynetwork.github.io/opensky-api/#citation-and-terms-of-use", retrievedAt: "2分ごと" },
  { name: "機種・登録記号", provider: "OpenSky Network の機体データベース（2025-08）", url: "https://opensky-network.org/datasets/metadata/", license: "OpenSky の利用条件による", retrievedAt: "2026-11-29" },
  { name: "便の経路（出発地・行き先）", provider: "Virtual Radar Server standing-data", url: "https://github.com/vradarserver/standing-data", license: "CC0", licenseUrl: "https://creativecommons.org/publicdomain/zero/1.0/", retrievedAt: "必要なときに取得（1日保存）" },
  { name: "空港", provider: "OurAirports", url: "https://ourairports.com/data/", license: "パブリックドメイン", retrievedAt: "2026-11-29" },
  { name: "空港・航空会社の日本語の名前", provider: "Wikidata", url: "https://www.wikidata.org/", license: "CC0", licenseUrl: "https://creativecommons.org/publicdomain/zero/1.0/", retrievedAt: "2026-11-29" },
  { name: "行き先の天気（METAR）", provider: "NOAA Aviation Weather Center", url: "https://aviationweather.gov/", license: "米国政府の作成物（著作権なし）", retrievedAt: "10分ごと" },
  { name: "地球儀の海岸線", provider: "Natural Earth", url: "https://www.naturalearthdata.com/", license: "パブリックドメイン", retrievedAt: "2026-11-29" },
];

export const sourcesEn: Source[] = [
  { name: "Aircraft positions", provider: "The OpenSky Network (Schäfer et al., “Bringing Up OpenSky: A Large-scale ADS-B Sensor Network for Research”, IPSN 2014)", url: "https://opensky-network.org/", license: "Non-commercial (contact OpenSky for commercial use of live data). Public web pages cite the paper above", licenseUrl: "https://openskynetwork.github.io/opensky-api/#citation-and-terms-of-use", retrievedAt: "every 2 minutes" },
  { name: "Aircraft types and registrations", provider: "OpenSky Network aircraft database (2025-08)", url: "https://opensky-network.org/datasets/metadata/", license: "OpenSky terms of use", retrievedAt: "2026-11-29" },
  { name: "Flight routes", provider: "Virtual Radar Server standing-data", url: "https://github.com/vradarserver/standing-data", license: "CC0", licenseUrl: "https://creativecommons.org/publicdomain/zero/1.0/", retrievedAt: "on demand (cached 1 day)" },
  { name: "Airports", provider: "OurAirports", url: "https://ourairports.com/data/", license: "Public domain", retrievedAt: "2026-11-29" },
  { name: "Japanese names of airports and airlines", provider: "Wikidata", url: "https://www.wikidata.org/", license: "CC0", licenseUrl: "https://creativecommons.org/publicdomain/zero/1.0/", retrievedAt: "2026-11-29" },
  { name: "Destination weather (METAR)", provider: "NOAA Aviation Weather Center", url: "https://aviationweather.gov/", license: "US government work (no copyright)", retrievedAt: "every 10 minutes" },
  { name: "Coastlines on the globe", provider: "Natural Earth", url: "https://www.naturalearthdata.com/", license: "Public domain", retrievedAt: "2026-11-29" },
];

export const ATTRIBUTION = {
  positions: "The OpenSky Network (https://opensky-network.org/)",
  aircraft: "OpenSky Network aircraft database",
  routes: "Virtual Radar Server standing-data (CC0)",
  airports: "OurAirports (public domain), Wikidata (CC0)",
  weather: "NOAA Aviation Weather Center",
};
