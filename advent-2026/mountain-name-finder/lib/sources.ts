import type { Source } from "@advent/attribution";

// 出典は画面と README に出す（利用条件は 2026-12-05 に確認）
export const sources: Source[] = [
  {
    name: "標高（Copernicus DEM GLO-90、90m）",
    provider: "European Union / ESA（Copernicus）。AWS のオープンデータ",
    url: "https://registry.opendata.aws/copernicus-dem/",
    license: "Copernicus WorldDEM-90 の Full, Free & Open ライセンス",
    licenseUrl: "https://dataspace.copernicus.eu/explore-data/data-collections/copernicus-contributing-missions/collections-description/COP-DEM",
    retrievedAt: "2026-12-05",
    credit:
      "produced using Copernicus WorldDEM-90 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved（北緯 34.5〜37°・東経 137.5〜140.5° を切り出し、2×2 の最大値で 6 秒角に縮めた）",
  },
  { name: "山頂（natural=peak / volcano）・地図", provider: "OpenStreetMap contributors（Overpass API）", url: "https://www.openstreetmap.org/copyright", license: "ODbL", licenseUrl: "https://opendatacommons.org/licenses/odbl/", retrievedAt: "2026-12-05" },
];
