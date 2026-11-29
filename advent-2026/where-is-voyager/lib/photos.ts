// 最接近などのときに探査機が撮った写真（NASA Image and Video Library。米国政府の作成物で著作権なし。出典は NASA/JPL）
// 2026-11-29 に images-api.nasa.gov の説明文で、どの探査機が撮ったかを確かめた
// body：最接近の天体（Horizons の ID）。pale blue dot のように最接近でない写真は date で置く
export interface Photo {
  craft: string;
  body?: number;
  date?: string;
  nasaId: string;
  title: { ja: string; en: string };
}

export const PHOTOS: Photo[] = [
  { craft: "voyager1", body: 599, nasaId: "PIA01384", title: { ja: "木星の大赤斑", en: "Jupiter's Great Red Spot" } },
  { craft: "voyager1", body: 699, nasaId: "PIA00024", title: { ja: "土星と衛星テティス・ディオネ（1980-11-03 撮影）", en: "Saturn with Tethys and Dione (Nov 3, 1980)" } },
  // NASA の PIA23645 の説明：「Executed on Valentine's Day 1990」
  { craft: "voyager1", date: "1990-02-14", nasaId: "PIA00452", title: { ja: "ペイル・ブルー・ドット：振り返って撮った地球（光の点）", en: "Pale Blue Dot: looking back at Earth (a point of light)" } },
  { craft: "voyager2", body: 699, nasaId: "PIA01364", title: { ja: "ボイジャー2号から見た土星", en: "Saturn taken from Voyager 2" } },
  { craft: "voyager2", body: 799, nasaId: "PIA18182", title: { ja: "ボイジャー2号が撮った天王星（1986年）", en: "Uranus as seen by Voyager 2 (1986)" } },
  { craft: "voyager2", body: 899, nasaId: "PIA01492", title: { ja: "海王星（ボイジャー2号が最後に撮った全体像から）", en: "Neptune, from Voyager 2's last whole-planet images" } },
  { craft: "newhorizons", body: 599, nasaId: "PIA09922", title: { ja: "木星のアンモニアの雲（2007年）", en: "Ammonia clouds on Jupiter (2007)" } },
  { craft: "newhorizons", body: 999, nasaId: "PIA19952", title: { ja: "冥王星の色の違い（2015-07-14 撮影）", en: "The rich color variations of Pluto (Jul 14, 2015)" } },
];

export const photoUrl = (id: string, size: "thumb" | "medium") => `https://images-assets.nasa.gov/image/${id}/${id}~${size}.jpg`;
export const photoPage = (id: string) => `https://images.nasa.gov/details/${id}`;
