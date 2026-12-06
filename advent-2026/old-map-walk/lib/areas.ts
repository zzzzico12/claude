/** 昔の建物を立ち上げる範囲（中心から RADIUS m）。scripts/old-buildings.mts と評価で使う */
export const AREAS = [
  { name: "フラットアイアン・マディソン広場", lat: 40.7411, lon: -73.9897 },
  { name: "ウォール街", lat: 40.7069, lon: -74.0101 },
  // 19 世紀の建物が多く残る街（評価で、今の台帳の階数とくらべられる建物を増やすため）
  { name: "ソーホー", lat: 40.7235, lon: -74.0005 },
  { name: "トライベッカ", lat: 40.7185, lon: -74.0085 },
];
export const RADIUS = 300;
