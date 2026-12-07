import type { Source } from "@advent/attribution";

// 出典は画面と README に出す（利用条件は 2026-12-06 に確認）
export const sources: Source[] = [
  {
    name: "高さごとの風の予報（GFS、気圧面 1000〜10 hPa）・地面の高さ",
    provider: "Open-Meteo.com（元のデータは NOAA の GFS）",
    url: "https://open-meteo.com/en/docs/gfs-api",
    license: "CC BY 4.0",
    licenseUrl: "https://open-meteo.com/en/licence",
    retrievedAt: "リアルタイム取得（放すたびに）",
    credit: "Weather data by Open-Meteo.com",
    nonCommercial: true,
    note: "無料版は非商用に限る（このサイトは広告・課金なし）",
  },
  {
    name: "地図・通った場所の名前（Nominatim）",
    provider: "OpenStreetMap contributors",
    url: "https://www.openstreetmap.org/copyright",
    license: "ODbL",
    licenseUrl: "https://opendatacommons.org/licenses/odbl/",
    retrievedAt: "リアルタイム取得",
  },
];

/** 評価だけに使ったデータ（README・記事用） */
export const evalSources: Source[] = [
  {
    name: "観測気球（ラジオゾンデ）の飛行記録",
    provider: "SondeHub（アマチュア無線家が受信した記録）",
    url: "https://github.com/projecthorus/sondehub-infra/wiki/SondeHub-Historic-Data",
    license: "CC BY-SA 2.0",
    licenseUrl: "https://creativecommons.org/licenses/by-sa/2.0/",
    retrievedAt: "2026-12-06",
  },
  {
    name: "過去の風の予報（Historical Forecast API、GFS）",
    provider: "Open-Meteo.com",
    url: "https://open-meteo.com/en/docs/historical-forecast-api",
    license: "CC BY 4.0",
    licenseUrl: "https://open-meteo.com/en/licence",
    retrievedAt: "2026-12-06",
    nonCommercial: true,
  },
];
