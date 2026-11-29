// NASA が公開している「行き先」の説明（AI に事実として渡す）。2026-11-29 に NASA のページで文面を確かめた
// https://science.nasa.gov/mission/voyager/frequently-asked-questions/ （向かう星座・遠ざかる速さ・近くを通る星）
// https://science.nasa.gov/mission/voyager/interstellar-mission/ （ボイジャー1号が星間空間に出た日と距離）
export const NASA_FACTS_URL = "https://science.nasa.gov/mission/voyager/frequently-asked-questions/";

export const DESTINATIONS: Record<string, { ja: string[]; en: string[] }> = {
  voyager1: {
    ja: [
      "NASA によると、ボイジャー1号は黄道面から北へ 35 度の向きに、1年に約 3.5 au の速さで太陽系から離れていて、へびつかい座の方向へ向かっている",
      "NASA によると、西暦 40,272 年（今から 38,200 年以上先）に、こぐま座の目立たない星 AC+79 3888 から 1.7 光年のところを通る",
      "NASA によると、ボイジャー1号は 2012 年 8 月 25 日に、太陽から約 122 au のところで星間空間に入った（人が作った物で初めて）",
    ],
    en: [
      "According to NASA, Voyager 1 is escaping the solar system at about 3.5 au per year, 35 degrees north of the ecliptic plane, aiming toward the constellation Ophiuchus",
      "According to NASA, in the year 40,272 AD (more than 38,200 years from now) Voyager 1 will come within 1.7 light years of an obscure star called AC+79 3888 in Ursa Minor",
      "According to NASA, Voyager 1 entered interstellar space on Aug. 25, 2012, at about 122 au from the Sun (the first human-made object to do so)",
    ],
  },
  voyager2: {
    ja: [
      "NASA によると、ボイジャー2号は黄道面から南へ 48 度の向きに、1年に約 3.1 au の速さで太陽系から離れていて、いて座とくじゃく座の方向へ向かっている",
      "NASA によると、約 40,000 年後に、アンドロメダ座の小さな星ロス 248 から約 1.7 光年のところを通る",
      "NASA によると、ボイジャー2号は 2018 年 11 月に星間空間に入った",
    ],
    en: [
      "According to NASA, Voyager 2 is escaping the solar system at about 3.1 au per year, 48 degrees south of the ecliptic plane, toward the constellations Sagittarius and Pavo",
      "According to NASA, in about 40,000 years Voyager 2 will come within about 1.7 light years of Ross 248, a small star in Andromeda",
      "According to NASA, Voyager 2 entered interstellar space in November 2018",
    ],
  },
};
