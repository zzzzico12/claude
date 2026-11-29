// 旅のスライドショーの写真（NASA Image and Video Library。米国政府の作成物で著作権なし）
// 2026-11-29 に images-api.nasa.gov の説明文で、どの探査機・いつの写真か、撮った人（credit）を確かめた
// - body：最接近の天体（Horizons の ID）。その最接近の時刻のスライドにする
// - date：最接近でない写真（打ち上げ・衛星・ペイル・ブルー・ドットなど）。説明文にある撮影日
// - size：ライブラリーにある、いちばん見やすい大きさ（medium がない写真が多い。orig はどれも 70KB 以下）
// - はやぶさ2・パーカーの探査中の写真は NASA のライブラリーに見つからなかった（JAXA の画像は利用条件が違うので使わない）
export interface Photo {
  craft: string;
  body?: number;
  date?: string;
  launch?: boolean;
  nasaId: string;
  size: "medium" | "small" | "orig";
  credit: string;
  title: { ja: string; en: string };
}

const JHUAPL = "NASA/JHUAPL/SwRI";

export const PHOTOS: Photo[] = [
  // ボイジャー1号
  { craft: "voyager1", date: "1977-09-05", launch: true, nasaId: "PIA21746", size: "medium", credit: "NASA/JPL-Caltech/KSC", title: { ja: "タイタン・セントール6号で打ち上げ", en: "Launch atop Titan/Centaur-6" } },
  // 説明：「recorded Sept. 18, 1977, by NASA Voyager 1 ... 11.66 million kilometers from Earth」
  { craft: "voyager1", date: "1977-09-18", nasaId: "PIA01967", size: "orig", credit: "NASA/JPL", title: { ja: "三日月形の地球と月（探査機が撮った初めての1枚）", en: "Crescent Earth and Moon (the first such picture taken by a spacecraft)" } },
  { craft: "voyager1", date: "1979-03-04", nasaId: "PIA00023", size: "small", credit: "NASA/JPL", title: { ja: "木星の衛星イオ", en: "Jupiter's moon Io" } },
  { craft: "voyager1", body: 599, nasaId: "PIA01384", size: "medium", credit: "NASA/JPL", title: { ja: "木星の大赤斑", en: "Jupiter's Great Red Spot" } },
  { craft: "voyager1", body: 699, nasaId: "PIA00024", size: "small", credit: "NASA/JPL", title: { ja: "土星と衛星テティス・ディオネ（1980-11-03 撮影）", en: "Saturn with Tethys and Dione (Nov 3, 1980)" } },
  // NASA の PIA23645 の説明：「Executed on Valentine's Day 1990」
  { craft: "voyager1", date: "1990-02-14", nasaId: "PIA00452", size: "orig", credit: "NASA/JPL", title: { ja: "ペイル・ブルー・ドット：振り返って撮った地球（光の点）", en: "Pale Blue Dot: looking back at Earth (a point of light)" } },
  // ボイジャー2号
  { craft: "voyager2", date: "1977-08-20", launch: true, nasaId: "PIA21745", size: "medium", credit: "NASA/JPL-Caltech", title: { ja: "タイタン・セントール7号で打ち上げ", en: "Launch atop Titan/Centaur-7" } },
  { craft: "voyager2", date: "1979-07-09", nasaId: "PIA00459", size: "small", credit: "NASA/JPL", title: { ja: "最接近のときに撮った木星の衛星エウロパ", en: "Jupiter's moon Europa during the closest approach" } },
  { craft: "voyager2", body: 599, nasaId: "PIA01369", size: "small", credit: "NASA/JPL", title: { ja: "ボイジャー2号から見た木星", en: "Jupiter from Voyager 2" } },
  { craft: "voyager2", body: 699, nasaId: "PIA01364", size: "small", credit: "NASA/JPL", title: { ja: "ボイジャー2号から見た土星", en: "Saturn taken from Voyager 2" } },
  { craft: "voyager2", date: "1986-01-24", nasaId: "PIA18185", size: "orig", credit: "NASA/JPL-Caltech", title: { ja: "天王星の衛星ミランダ", en: "Uranus's icy moon Miranda" } },
  { craft: "voyager2", body: 799, nasaId: "PIA18182", size: "medium", credit: "NASA/JPL-Caltech", title: { ja: "ボイジャー2号が撮った天王星（1986年）", en: "Uranus as seen by Voyager 2 (1986)" } },
  { craft: "voyager2", date: "1989-08-22", nasaId: "PIA02211", size: "small", credit: "NASA/JPL", title: { ja: "海王星の衛星トリトン", en: "Neptune's largest moon, Triton" } },
  { craft: "voyager2", body: 899, nasaId: "PIA01492", size: "medium", credit: "NASA/JPL", title: { ja: "海王星（ボイジャー2号が最後に撮った全体像から）", en: "Neptune, from Voyager 2's last whole-planet images" } },
  // ニュー・ホライズンズ
  { craft: "newhorizons", date: "2006-01-19", launch: true, nasaId: "KSC-06pd0084", size: "medium", credit: "NASA/Ken Thornsley", title: { ja: "アトラスVロケットで打ち上げ", en: "Liftoff on an Atlas V rocket" } },
  { craft: "newhorizons", body: 599, nasaId: "PIA09922", size: "orig", credit: JHUAPL, title: { ja: "木星のアンモニアの雲（2007年）", en: "Ammonia clouds on Jupiter (2007)" } },
  // 説明：「just before closest approach on July 14, 2015」
  { craft: "newhorizons", date: "2015-07-14", nasaId: "PIA19968", size: "medium", credit: JHUAPL, title: { ja: "冥王星の衛星カロン（最接近の直前）", en: "Pluto's moon Charon, just before closest approach" } },
  { craft: "newhorizons", body: 999, nasaId: "PIA19952", size: "medium", credit: JHUAPL, title: { ja: "冥王星の色の違い（2015-07-14 撮影）", en: "The rich color variations of Pluto (Jul 14, 2015)" } },
  // パーカー・ソーラー・プローブ
  { craft: "parker", date: "2018-08-12", launch: true, nasaId: "NHQ201808120009", size: "medium", credit: "NASA/Bill Ingalls", title: { ja: "デルタIVヘビーで打ち上げ", en: "Launch on a Delta IV Heavy" } },
];

export const photoUrl = (id: string, size: "thumb" | "small" | "medium" | "orig") => `https://images-assets.nasa.gov/image/${id}/${id}~${size}.jpg`;
export const photoPage = (id: string) => `https://images.nasa.gov/details/${id}`;
