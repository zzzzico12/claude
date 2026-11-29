// NASA・JAXA が公開している探査機の説明（AI の解説に事実として渡す）と、軌道からは計算できない旅の節目
// 2026-11-29 に各ページで文面を確かめた。行き先（ボイジャー）は destinations.ts
import { DESTINATIONS } from "./destinations.js";

export interface Statement {
  ja: string;
  en: string;
  url: string;
}

const NASA_VOYAGER = "https://science.nasa.gov/mission/voyager/";
const NASA_NH = "https://science.nasa.gov/mission/new-horizons/";
const NASA_PSP = "https://science.nasa.gov/mission/parker-solar-probe/";
const JAXA_HYB2 = "https://global.jaxa.jp/projects/sas/hayabusa2/";
const JAXA_HYB2_SCHEDULE = "https://www.hayabusa2.jaxa.jp/en/news/schedule/";
const JAXA_TORIFUNE = "https://global.jaxa.jp/press/2026/07/20260730-1_e.html";
const NASA_INTERSTELLAR = "https://science.nasa.gov/mission/voyager/interstellar-mission/";

export const STATEMENTS: Record<string, Statement[]> = {
  voyager1: [
    { ja: "NASA によると、ボイジャー1号と2号は、太陽圏の外で動いているただ2つの探査機", en: "According to NASA, Voyager 1 and its twin Voyager 2 are the only spacecraft ever to operate outside the heliosphere", url: NASA_VOYAGER },
    { ja: "NASA によると、ボイジャー1号は 2026 年 11 月 18 日に、人が作った物で初めて地球から1光日のところに達した", en: "According to NASA, on Nov. 18, 2026, Voyager 1 became the first human-made object to travel one light-day away from Earth", url: NASA_VOYAGER },
    { ja: "NASA によると、ボイジャーには地球の音や画像を収めた金色のレコードが積まれていて、中身はカール・セーガンが率いる委員会が選んだ", en: "According to NASA, the Voyagers carry a golden record whose contents were selected by a committee led by Carl Sagan", url: NASA_VOYAGER },
  ],
  voyager2: [
    { ja: "NASA によると、ボイジャー1号と2号は、太陽圏の外で動いているただ2つの探査機", en: "According to NASA, Voyager 1 and its twin Voyager 2 are the only spacecraft ever to operate outside the heliosphere", url: NASA_VOYAGER },
    { ja: "NASA によると、ボイジャーには地球の音や画像を収めた金色のレコードが積まれていて、中身はカール・セーガンが率いる委員会が選んだ", en: "According to NASA, the Voyagers carry a golden record whose contents were selected by a committee led by Carl Sagan", url: NASA_VOYAGER },
  ],
  newhorizons: [
    { ja: "NASA によると、ニュー・ホライズンズは冥王星を間近で調べた初めての探査機で、2015 年 7 月 14 日に冥王星とその衛星のそばを通った", en: "According to NASA, New Horizons was the first spacecraft to explore Pluto up close, flying by the dwarf planet and its moons on July 14, 2015", url: NASA_NH },
    { ja: "NASA によると、2019 年 1 月 1 日に、それまでで最も遠い探査の目標アロコスのそばを通った", en: "According to NASA, on Jan. 1, 2019, New Horizons flew past Arrokoth, the most distant target in history", url: NASA_NH },
    { ja: "NASA によると、ニュー・ホライズンズは今もカイパーベルトの奥で元気に動いている", en: "According to NASA, the New Horizons spacecraft remains healthy deep in the Kuiper Belt", url: NASA_NH },
  ],
  hayabusa2: [
    { ja: "JAXA によると、はやぶさ2は 2018 年 6 月 27 日に小惑星リュウグウに着いた", en: "According to JAXA, Hayabusa2 arrived at asteroid Ryugu on June 27, 2018", url: JAXA_HYB2_SCHEDULE },
    { ja: "JAXA によると、2019 年 2 月 22 日にリュウグウに着地して、表面の試料を集めた", en: "According to JAXA, on February 22, 2019, Hayabusa2 touched down on Ryugu and collected samples from the surface", url: JAXA_HYB2 },
    { ja: "JAXA によると、2020 年 12 月 5 日に試料の入ったカプセルを地球へ送り出し、カプセルは 12 月 6 日にオーストラリアで回収された", en: "According to JAXA, on December 5, 2020 Hayabusa2 sent the sample capsule back to Earth, and it was recovered on December 6 in Australia", url: JAXA_HYB2 },
    { ja: "JAXA によると、はやぶさ2自身は旅を続けていて（拡張ミッション）、2031 年に小惑星 1998 KY26 を調べる予定", en: "According to JAXA, Hayabusa2 continues on an extended mission and is scheduled to explore asteroid 1998 KY26 in 2031", url: JAXA_HYB2 },
    { ja: "JAXA によると、2026 年 7 月 5 日に小惑星トリフネ（2001 CC21）のそばを通り、トリフネの中心から約 744 m まで近づいた（太陽系の天体のそばを通る探査で、いちばん近い記録）", en: "According to JAXA, on 5 July 2026 Hayabusa2 flew past asteroid Torifune (2001 CC21), coming within about 744 m of its center, a new record for closest approach in a Solar System body flyby", url: JAXA_TORIFUNE },
  ],
  parker: [
    { ja: "NASA によると、パーカー・ソーラー・プローブは太陽のことを大きく塗りかえる探査機で、2021 年に初めて太陽のコロナの中を飛んだ", en: "According to NASA, Parker Solar Probe will revolutionize our understanding of the Sun, and in 2021 became the first spacecraft to fly through the corona", url: NASA_PSP },
    { ja: "NASA によると、太陽にいちばん近づいたときの速さは、時速約 70 万 km", en: "According to NASA, at closest approach Parker Solar Probe hurtles around the Sun at approximately 700,000 kph (430,000 mph)", url: NASA_PSP },
    { ja: "NASA によると、7年で太陽のまわりを 24 周する", en: "According to NASA, over seven years the spacecraft will complete 24 orbits around the Sun", url: NASA_PSP },
  ],
};

/** AI に渡す、その探査機の公式の説明（行き先を含む） */
export function statementsFor(craft: string, lang: "ja" | "en"): string[] {
  return [...(STATEMENTS[craft] ?? []).map((s) => s[lang]), ...(DESTINATIONS[craft]?.[lang] ?? [])];
}

/** 軌道からは計算できない節目（NASA・JAXA の発表）。month: true は日まで決まっていないもの */
export interface Recorded {
  craft: string;
  date: string;
  month?: boolean;
  title: { ja: string; en: string };
  url: string;
}

export const RECORDED: Recorded[] = [
  { craft: "voyager1", date: "2012-08-25", title: { ja: "星間空間に入る（人が作った物で初めて）", en: "Enters interstellar space (first human-made object)" }, url: NASA_INTERSTELLAR },
  // NASA のページで 11 月 5 日と 11 月 25 日の両方が書かれているので、月までにする
  { craft: "voyager2", date: "2018-11-01", month: true, title: { ja: "星間空間に入る", en: "Enters interstellar space" }, url: NASA_INTERSTELLAR },
  { craft: "newhorizons", date: "2019-01-01", title: { ja: "アロコスのそばを通る（いちばん遠い探査）", en: "Flies past Arrokoth (the most distant target)" }, url: NASA_NH },
  { craft: "hayabusa2", date: "2018-06-27", title: { ja: "小惑星リュウグウに着く", en: "Arrives at asteroid Ryugu" }, url: JAXA_HYB2_SCHEDULE },
  { craft: "hayabusa2", date: "2019-02-22", title: { ja: "リュウグウに着地して試料を集める", en: "Touches down on Ryugu and collects samples" }, url: JAXA_HYB2 },
  { craft: "hayabusa2", date: "2020-12-06", title: { ja: "カプセルがオーストラリアで回収される", en: "Sample capsule recovered in Australia" }, url: JAXA_HYB2 },
  // JAXA の発表の時刻（18:30）は日本時間と読める。日付だけを使う
  { craft: "hayabusa2", date: "2026-07-05", title: { ja: "小惑星トリフネの中心から約 744 m を通る（最も近いフライバイの記録）", en: "Passes about 744 m from the center of asteroid Torifune (closest flyby record)" }, url: JAXA_TORIFUNE },
];
