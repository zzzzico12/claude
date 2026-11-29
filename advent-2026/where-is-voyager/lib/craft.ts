// 探査機と天体の一覧。打ち上げ日は Wikidata（P619）で 2026-11-29 に確かめたもの
export const UA = "advent-2026-where-is-voyager (https://github.com/zzzzico12/claude)";

export interface Craft {
  key: string;
  /** JPL Horizons の ID */
  horizons: number;
  /** DSN Now での名前 */
  dsn: string;
  wikidata: string;
  name: { ja: string; en: string };
  /** 打ち上げ日（Wikidata） */
  launch: string;
  /** 位置を取る間隔（日）。太陽の近くを速く回る探査機は細かく */
  stepDays: number;
  /** 最接近を探す天体（Horizons の ID）。sun は太陽にいちばん近づいたとき */
  flybys: number[];
  /** Horizons の軌道の予報の終わり（2026-11-29 に確かめた）。ない探査機は END まで */
  until?: string;
  color: string;
}

export const CRAFT: Craft[] = [
  { key: "voyager1", horizons: -31, dsn: "VGR1", wikidata: "Q48469", name: { ja: "ボイジャー1号", en: "Voyager 1" }, launch: "1977-09-05", stepDays: 5, flybys: [599, 699], color: "#f2b134" },
  { key: "voyager2", horizons: -32, dsn: "VGR2", wikidata: "Q48475", name: { ja: "ボイジャー2号", en: "Voyager 2" }, launch: "1977-08-20", stepDays: 5, flybys: [599, 699, 799, 899], color: "#ef7b45" },
  { key: "newhorizons", horizons: -98, dsn: "NHPC", wikidata: "Q48461", name: { ja: "ニュー・ホライズンズ", en: "New Horizons" }, launch: "2006-01-19", stepDays: 5, flybys: [599, 999], color: "#5fb3e8" },
  { key: "hayabusa2", horizons: -37, dsn: "HYB2", wikidata: "Q2113134", name: { ja: "はやぶさ2", en: "Hayabusa2" }, launch: "2014-12-03", stepDays: 2, flybys: [399], color: "#7cd18c", until: "2027-02-18" },
  { key: "parker", horizons: -96, dsn: "SPP", wikidata: "Q899091", name: { ja: "パーカー・ソーラー・プローブ", en: "Parker Solar Probe" }, launch: "2018-08-12", stepDays: 1, flybys: [299, 10], color: "#d77ad6", until: "2029-12-31" },
];

/** 年表の終わり（未来の予報もここまで） */
export const END = "2040-01-01";

export interface Body {
  id: number;
  name: { ja: string; en: string };
  stepDays: number;
  color: string;
  /** 見た目の大きさ（3D の点の大きさ。実際の比ではない） */
  size: number;
}

export const BODIES: Body[] = [
  { id: 199, name: { ja: "水星", en: "Mercury" }, stepDays: 2, color: "#a7a19a", size: 0.6 },
  { id: 299, name: { ja: "金星", en: "Venus" }, stepDays: 2, color: "#e6c98f", size: 0.9 },
  { id: 399, name: { ja: "地球", en: "Earth" }, stepDays: 2, color: "#4f8fe0", size: 1 },
  { id: 499, name: { ja: "火星", en: "Mars" }, stepDays: 4, color: "#d2673f", size: 0.7 },
  { id: 599, name: { ja: "木星", en: "Jupiter" }, stepDays: 10, color: "#d8b48a", size: 2 },
  { id: 699, name: { ja: "土星", en: "Saturn" }, stepDays: 10, color: "#e3cf96", size: 1.8 },
  { id: 799, name: { ja: "天王星", en: "Uranus" }, stepDays: 20, color: "#9fd8e0", size: 1.4 },
  { id: 899, name: { ja: "海王星", en: "Neptune" }, stepDays: 20, color: "#5f7fe8", size: 1.4 },
  { id: 999, name: { ja: "冥王星", en: "Pluto" }, stepDays: 20, color: "#c7b6a3", size: 0.6 },
];

/** 最接近の名前（太陽は 10） */
export const bodyName = (id: number) => (id === 10 ? { ja: "太陽", en: "Sun" } : BODIES.find((b) => b.id === id)!.name);

/** 1 au（km）。IAU 2012 */
export const AU_KM = 149_597_870.7;
/** 光の速さ（km/s）。定義値 */
export const C_KM_S = 299_792.458;
