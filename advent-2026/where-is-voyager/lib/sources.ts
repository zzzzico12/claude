import type { Source } from "@advent/attribution";

// 出典は画面・README・API の応答にここから出す（利用条件は 2026-11-29 に確認）
export const sources: Source[] = [
  {
    name: "探査機と惑星の位置（Horizons）",
    provider: "NASA JPL Solar System Dynamics",
    url: "https://ssd.jpl.nasa.gov/horizons/",
    license: "米国政府の作成物（著作権なし）。出典として NASA/JPL を表示",
    licenseUrl: "https://www.jpl.nasa.gov/jpl-image-use-policy",
    retrievedAt: "軌道は 2026-11-29 に取得、今の距離は1時間ごと",
  },
  {
    name: "打ち上げ日",
    provider: "Wikidata",
    url: "https://www.wikidata.org/",
    license: "CC0",
    licenseUrl: "https://creativecommons.org/publicdomain/zero/1.0/",
    retrievedAt: "2026-11-29",
  },
];

export const sourcesEn: Source[] = [
  {
    name: "Spacecraft and planet positions (Horizons)",
    provider: "NASA JPL Solar System Dynamics",
    url: "https://ssd.jpl.nasa.gov/horizons/",
    license: "US government work (no copyright). Credit NASA/JPL",
    licenseUrl: "https://www.jpl.nasa.gov/jpl-image-use-policy",
    retrievedAt: "trajectories retrieved 2026-11-29; current distances hourly",
  },
  {
    name: "Launch dates",
    provider: "Wikidata",
    url: "https://www.wikidata.org/",
    license: "CC0",
    licenseUrl: "https://creativecommons.org/publicdomain/zero/1.0/",
    retrievedAt: "2026-11-29",
  },
];

export const ATTRIBUTION = { positions: "NASA JPL Horizons (https://ssd.jpl.nasa.gov/horizons/)", launchDates: "Wikidata (CC0)" };
