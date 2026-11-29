// 旅の節目の写真（NASA Image and Video Library。米国政府の作成物で著作権なし）
// 2026-11-29 に images-api.nasa.gov の説明文で、どの探査機・いつの写真か、撮った人（credit）を確かめた
// - body：最接近の天体（Horizons の ID）。その最接近のカードに付ける
// - date：最接近でない写真（打ち上げ・ペイル・ブルー・ドット）。その日のカードにする
// - はやぶさ2・パーカーの最接近の写真は NASA のライブラリーに見つからなかった（JAXA の画像は利用条件が違うので使わない）
export interface Photo {
  craft: string;
  body?: number;
  date?: string;
  launch?: boolean;
  nasaId: string;
  credit: string;
  title: { ja: string; en: string };
}

export const PHOTOS: Photo[] = [
  // 打ち上げ（NASA の説明：Voyager 1 は 1977-09-05、Titan/Centaur-6）
  { craft: "voyager1", date: "1977-09-05", launch: true, nasaId: "PIA21746", credit: "NASA/JPL-Caltech/KSC", title: { ja: "タイタン・セントール6号で打ち上げ", en: "Launch atop Titan/Centaur-6" } },
  { craft: "voyager1", body: 599, nasaId: "PIA01384", credit: "NASA/JPL", title: { ja: "木星の大赤斑", en: "Jupiter's Great Red Spot" } },
  { craft: "voyager1", body: 699, nasaId: "PIA00024", credit: "NASA/JPL", title: { ja: "土星と衛星テティス・ディオネ（1980-11-03 撮影）", en: "Saturn with Tethys and Dione (Nov 3, 1980)" } },
  // NASA の PIA23645 の説明：「Executed on Valentine's Day 1990」
  { craft: "voyager1", date: "1990-02-14", nasaId: "PIA00452", credit: "NASA/JPL", title: { ja: "ペイル・ブルー・ドット：振り返って撮った地球（光の点）", en: "Pale Blue Dot: looking back at Earth (a point of light)" } },
  { craft: "voyager2", date: "1977-08-20", launch: true, nasaId: "PIA21745", credit: "NASA/JPL-Caltech", title: { ja: "タイタン・セントール7号で打ち上げ", en: "Launch atop Titan/Centaur-7" } },
  { craft: "voyager2", body: 599, nasaId: "PIA01369", credit: "NASA/JPL", title: { ja: "ボイジャー2号から見た木星", en: "Jupiter from Voyager 2" } },
  { craft: "voyager2", body: 699, nasaId: "PIA01364", credit: "NASA/JPL", title: { ja: "ボイジャー2号から見た土星", en: "Saturn taken from Voyager 2" } },
  { craft: "voyager2", body: 799, nasaId: "PIA18182", credit: "NASA/JPL-Caltech", title: { ja: "ボイジャー2号が撮った天王星（1986年）", en: "Uranus as seen by Voyager 2 (1986)" } },
  { craft: "voyager2", body: 899, nasaId: "PIA01492", credit: "NASA/JPL", title: { ja: "海王星（ボイジャー2号が最後に撮った全体像から）", en: "Neptune, from Voyager 2's last whole-planet images" } },
  { craft: "newhorizons", date: "2006-01-19", launch: true, nasaId: "KSC-06pd0084", credit: "NASA/Ken Thornsley", title: { ja: "アトラスVロケットで打ち上げ", en: "Liftoff on an Atlas V rocket" } },
  { craft: "newhorizons", body: 599, nasaId: "PIA09922", credit: "NASA/JHUAPL/SwRI", title: { ja: "木星のアンモニアの雲（2007年）", en: "Ammonia clouds on Jupiter (2007)" } },
  { craft: "newhorizons", body: 999, nasaId: "PIA19952", credit: "NASA/JHUAPL/SwRI", title: { ja: "冥王星の色の違い（2015-07-14 撮影）", en: "The rich color variations of Pluto (Jul 14, 2015)" } },
  { craft: "parker", date: "2018-08-12", launch: true, nasaId: "NHQ201808120009", credit: "NASA/Bill Ingalls", title: { ja: "デルタIVヘビーで打ち上げ", en: "Launch on a Delta IV Heavy" } },
];

// 写真によっては medium がない（PIA01369 は small と orig だけ）ので、画面では small → thumb の順に試す
export const photoUrl = (id: string, size: "thumb" | "small" | "medium") => `https://images-assets.nasa.gov/image/${id}/${id}~${size}.jpg`;
export const photoPage = (id: string) => `https://images.nasa.gov/details/${id}`;
