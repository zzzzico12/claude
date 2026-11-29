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
    name: "探査機が撮った写真・打ち上げの写真",
    provider: "NASA Image and Video Library（NASA/JPL）",
    url: "https://images.nasa.gov/",
    license: "米国政府の作成物（著作権なし）。出典は写真ごとに表示（NASA/JPL など）",
    licenseUrl: "https://www.nasa.gov/nasa-brand-center/images-and-media/",
    retrievedAt: "2026-11-29",
  },
  {
    name: "探査機の説明・行き先",
    provider: "NASA Science（science.nasa.gov）・JAXA（はやぶさ2）",
    url: "https://science.nasa.gov/mission/voyager/",
    license: "NASA は米国政府の作成物。JAXA は文面を事実として要約して使用（写真は使わない）",
    retrievedAt: "2026-11-29",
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
    name: "Photos by the spacecraft and launch photos",
    provider: "NASA Image and Video Library (NASA/JPL)",
    url: "https://images.nasa.gov/",
    license: "US government work (no copyright). Credit shown with each photo (NASA/JPL etc.)",
    licenseUrl: "https://www.nasa.gov/nasa-brand-center/images-and-media/",
    retrievedAt: "2026-11-29",
  },
  {
    name: "Mission descriptions and destinations",
    provider: "NASA Science (science.nasa.gov), JAXA (Hayabusa2)",
    url: "https://science.nasa.gov/mission/voyager/",
    license: "NASA: US government work. JAXA: facts summarized from its pages (no JAXA images used)",
    retrievedAt: "2026-11-29",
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
