import type { Source } from "@advent/attribution";

// 出典は画面と README に出す（利用条件は 2026-12-20 に確認）
export const sources: Source[] = [
  {
    name: "人口のマス目（GHS-POP R2023A、2025 年、30 秒角）",
    provider: "欧州委員会 共同研究センター（JRC）Global Human Settlement Layer",
    url: "https://human-settlement.emergency.copernicus.eu/ghs_pop2023.php",
    license: "CC BY 4.0",
    licenseUrl: "https://creativecommons.org/licenses/by/4.0/",
    retrievedAt: "2026-12-20",
    credit: "Schiavina M., Freire S., Carioli A., MacManus K. (2023): GHS-POP R2023A - GHS population grid multitemporal (1975-2030). European Commission, Joint Research Centre (JRC)",
    note: "2 度のマス目に足し合わせ、人口の重心を地点にした（変更あり）",
  },
  {
    name: "0〜14 歳の人口の割合（国別）",
    provider: "世界銀行 World Development Indicators（SP.POP.0014.TO.ZS。もとは国連 World Population Prospects）",
    url: "https://data.worldbank.org/indicator/SP.POP.0014.TO.ZS",
    license: "CC BY 4.0",
    licenseUrl: "https://creativecommons.org/licenses/by/4.0/",
    retrievedAt: "2026-12-20",
    note: "人口にかけて、配る子どもの数にした。データのない国は世界の値を使った",
  },
  {
    name: "国境・都市の名前（日本語名）",
    provider: "Natural Earth（admin 0 countries 50m・populated places 10m）",
    url: "https://www.naturalearthdata.com/",
    license: "パブリックドメイン",
    retrievedAt: "2026-12-20",
  },
  {
    name: "タイムゾーンの境界",
    provider: "timezone-boundary-builder（timezonefinder で引いた）",
    url: "https://github.com/evansiroky/timezone-boundary-builder",
    license: "ODbL 1.0",
    licenseUrl: "https://opendatacommons.org/licenses/odbl/1-0/",
    retrievedAt: "2026-12-20",
  },
  {
    name: "天気の予報（2026 年 12 月 24〜25 日）",
    provider: "Open-Meteo",
    url: "https://open-meteo.com/",
    license: "CC BY 4.0",
    licenseUrl: "https://creativecommons.org/licenses/by/4.0/",
    retrievedAt: "2026-12-20",
    nonCommercial: true,
    credit: "Weather data by Open-Meteo.com",
    note: "無料の API は非商用に限る。予報なので、実際の天気とは違うことがある",
  },
  {
    name: "経路の最適化",
    provider: "Google OR-Tools（ルーティング）",
    url: "https://developers.google.com/optimization",
    license: "Apache 2.0",
    licenseUrl: "https://www.apache.org/licenses/LICENSE-2.0",
    retrievedAt: "—",
  },
];
