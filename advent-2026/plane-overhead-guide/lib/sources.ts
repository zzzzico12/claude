import type { Source } from "@advent/attribution";

// 出典は画面・README・API の応答にここから出す（利用条件は 2026-11-29 に確認。adsb.lol は 2026-12-03）
// 飛行機の位置と機種は adsb.lol（ODbL）。前は OpenSky Network を使っていたが、利用条件（研究・非商用、配り直し）が公開デモに合わないおそれがあるのでやめた（2026-12-03）
export const sources: Source[] = [
  { name: "飛行機の位置・機種・登録記号", provider: "ADSB.lol contributors（adsb.lol）", url: "https://www.adsb.lol/", license: "ODbL（この画面の位置のデータ、/api/world・/api/live の応答も ODbL）", licenseUrl: "https://opendatacommons.org/licenses/odbl/", retrievedAt: "地球儀全体は3時間ごと、拡大したところは2分ごと" },
  { name: "便の経路（出発地・行き先）", provider: "Virtual Radar Server standing-data", url: "https://github.com/vradarserver/standing-data", license: "CC0", licenseUrl: "https://creativecommons.org/publicdomain/zero/1.0/", retrievedAt: "必要なときに取得（1日保存）" },
  { name: "空港", provider: "OurAirports", url: "https://ourairports.com/data/", license: "パブリックドメイン", retrievedAt: "2026-11-29" },
  { name: "空港・航空会社の日本語の名前", provider: "Wikidata", url: "https://www.wikidata.org/", license: "CC0", licenseUrl: "https://creativecommons.org/publicdomain/zero/1.0/", retrievedAt: "2026-11-29" },
  { name: "行き先の天気（METAR）", provider: "NOAA Aviation Weather Center", url: "https://aviationweather.gov/", license: "米国政府の作成物（著作権なし）", retrievedAt: "10分ごと" },
  { name: "地球儀の海岸線", provider: "Natural Earth", url: "https://www.naturalearthdata.com/", license: "パブリックドメイン", retrievedAt: "2026-11-29" },
];

export const sourcesEn: Source[] = [
  { name: "Aircraft positions, types and registrations", provider: "ADSB.lol contributors (adsb.lol)", url: "https://www.adsb.lol/", license: "ODbL (the position data on this page and from /api/world and /api/live is also ODbL)", licenseUrl: "https://opendatacommons.org/licenses/odbl/", retrievedAt: "whole globe every 3 hours, zoomed-in area every 2 minutes" },
  { name: "Flight routes", provider: "Virtual Radar Server standing-data", url: "https://github.com/vradarserver/standing-data", license: "CC0", licenseUrl: "https://creativecommons.org/publicdomain/zero/1.0/", retrievedAt: "on demand (cached 1 day)" },
  { name: "Airports", provider: "OurAirports", url: "https://ourairports.com/data/", license: "Public domain", retrievedAt: "2026-11-29" },
  { name: "Japanese names of airports and airlines", provider: "Wikidata", url: "https://www.wikidata.org/", license: "CC0", licenseUrl: "https://creativecommons.org/publicdomain/zero/1.0/", retrievedAt: "2026-11-29" },
  { name: "Destination weather (METAR)", provider: "NOAA Aviation Weather Center", url: "https://aviationweather.gov/", license: "US government work (no copyright)", retrievedAt: "every 10 minutes" },
  { name: "Coastlines on the globe", provider: "Natural Earth", url: "https://www.naturalearthdata.com/", license: "Public domain", retrievedAt: "2026-11-29" },
];

export const ATTRIBUTION = {
  positions: "ADSB.lol contributors (https://www.adsb.lol/), ODbL 1.0 (https://opendatacommons.org/licenses/odbl/)",
  license: "Position data in this response is made available under the Open Database License (ODbL) 1.0",
  routes: "Virtual Radar Server standing-data (CC0)",
  airports: "OurAirports (public domain), Wikidata (CC0)",
  weather: "NOAA Aviation Weather Center",
};
