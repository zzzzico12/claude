// 旅の速さ（1 日に進む km）。文献の値
//
// - 徒歩 30 km：ローマの軍の行軍は 1 日 20 ローマ・マイル（約 30 km、ウェゲティウス『軍事論』1.9）。旅人の徒歩もおおむね同じとされる
// - 馬車 25 km：荷を積んだ馬車・牛車はおそくて 1 日 20〜25 km ほど（Casson『古代の旅』）
// - 早馬 75 km：帝国の駅伝（クルスス・プブリクス）の使者は馬を替えながら 1 日 50 ローマ・マイル（約 75 km）が平均とされる（Ramsay 1925）
// - 船 150 km：地中海の商船は追い風で 4〜6 ノット、向かい風で 2〜2.5 ノット（Casson『古代の船と航海』）。昼夜走る平均として 1 日 150 km。
//   乗るたびに港で船を待つ日を 1 日足す。11〜3 月は航海の季節の外（mare clausum）
export const MODES = {
  walk: { label: "徒歩", kmPerDay: 30, slope: true },
  wagon: { label: "馬車", kmPerDay: 25, slope: true },
  courier: { label: "早馬", kmPerDay: 75, slope: false },
} as const;
export type Mode = keyof typeof MODES;
export const SHIP_KM_PER_DAY = 150;
export const PORT_WAIT_DAYS = 1;

/** 陸の区間の日数。坂（平均の勾配、%）のある区間は、徒歩・馬車を遅く（勾配 10% で 1.3 倍） */
export function landDays(km: number, slope: number, mode: Mode): number {
  const m = MODES[mode];
  const f = m.slope ? 1 + 0.03 * Math.max(0, slope) : 1;
  return (km / m.kmPerDay) * f;
}
export const seaDays = (km: number) => km / SHIP_KM_PER_DAY;
