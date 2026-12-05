// 見る場所：フィンランドの主な港を見渡せるところ（日本からでも試せるように）。現在地も使える
export interface Place {
  id: string;
  name: string;
  lat: number;
  lon: number;
  /** その港のコード（質問で「この港」と言ったとき） */
  port: string;
}

export const PLACES: Place[] = [
  { id: "helsinki", name: "ヘルシンキ（マーケット広場）", lat: 60.1672, lon: 24.9533, port: "FIHEL" },
  { id: "helsinki-west", name: "ヘルシンキ（西港）", lat: 60.1505, lon: 24.9165, port: "FIHEL" },
  { id: "vuosaari", name: "ヘルシンキ（ヴオサーリ港）", lat: 60.2045, lon: 25.1905, port: "FIHEL" },
  { id: "turku", name: "トゥルク（港）", lat: 60.4345, lon: 22.2215, port: "FITKU" },
  { id: "naantali", name: "ナーンタリ", lat: 60.4655, lon: 22.0255, port: "FINLI" },
  { id: "kotka", name: "コトカ（ムッサロ）", lat: 60.4405, lon: 26.9155, port: "FIKTK" },
  { id: "hamina", name: "ハミナ", lat: 60.5455, lon: 27.1655, port: "FIHMN" },
  { id: "rauma", name: "ラウマ", lat: 61.1265, lon: 21.4555, port: "FIRAU" },
  { id: "hanko", name: "ハンコ", lat: 59.8205, lon: 22.9655, port: "FIHKO" },
  { id: "mariehamn", name: "マリエハムン（オーランド）", lat: 60.0945, lon: 19.9265, port: "FIMHQ" },
  { id: "vaasa", name: "ヴァーサ", lat: 63.0875, lon: 21.5655, port: "FIVAA" },
  { id: "oulu", name: "オウル", lat: 65.0065, lon: 25.4055, port: "FIOUL" },
];

/** 見る範囲（km）。岸から船がはっきり見えるのは 10 km ほど */
export const VIEW_KM = 12;
