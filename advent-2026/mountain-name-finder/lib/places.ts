// 撮った場所の候補（地図を押さなくても試せるように）。目の高さは展望台なら建物の高さ
export interface Place {
  name: string;
  lat: number;
  lon: number;
  eye: number;
}

export const PLACES: Place[] = [
  { name: "東京スカイツリー（天望回廊）", lat: 35.7101, lon: 139.8107, eye: 450 },
  { name: "東京都庁（展望室）", lat: 35.6896, lon: 139.6922, eye: 202 },
  { name: "横浜ランドマークタワー", lat: 35.4547, lon: 139.6316, eye: 273 },
  { name: "江の島", lat: 35.2995, lon: 139.4806, eye: 60 },
  { name: "山中湖", lat: 35.4167, lon: 138.8746, eye: 2 },
  { name: "河口湖", lat: 35.517, lon: 138.7516, eye: 2 },
  { name: "甲府", lat: 35.662, lon: 138.5683, eye: 2 },
  { name: "松本城", lat: 36.2386, lon: 137.9688, eye: 2 },
  { name: "美ヶ原", lat: 36.226, lon: 138.107, eye: 2 },
  { name: "筑波山", lat: 36.2253, lon: 140.1067, eye: 2 },
];
