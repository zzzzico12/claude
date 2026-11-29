// 飛行機を押したときの解説（AI）。事実（便名・機種・経路・高さ・距離・行き先の天気）はすべてコードで出し、AI は文章だけ。数字は照合する
import { checkNumbers, extractNumbers, generateText, ignoreYears } from "@advent/ai";
import { compass, distanceKm } from "./geo.js";
import type { Flight } from "./flight.js";
import { weatherWord } from "./weather-word.js";

export type Lang = "ja" | "en";
const r1 = (x: number) => Math.round(x * 10) / 10;

export function factsFor(p: Flight, lang: Lang) {
  const ja = lang === "ja";
  const ap = (a: NonNullable<NonNullable<Flight["route"]>["toAirport"]>) => ({ name: (ja ? a.ja : undefined) ?? a.name, city: a.city, iata: a.iata });
  const to = p.route?.toAirport;
  return {
    flight: p.callsign || null,
    airline: p.airline ? ((ja ? p.airline.ja : p.airline.en) ?? p.airline.en ?? p.airline.ja ?? p.airline.code) : null,
    aircraft: p.aircraft ? { model: [p.aircraft.manufacturer, p.aircraft.model].filter(Boolean).join(" ") || p.aircraft.typecode, typecode: p.aircraft.typecode, registration: p.aircraft.registration ?? null } : null,
    position: {
      altitudeM: p.altM != null ? Math.round(p.altM) : null,
      speedKmh: p.speedKmh != null ? Math.round(p.speedKmh) : null,
      heading: p.track != null ? compass(p.track, lang) : null,
      climbing: p.vrate == null ? null : p.vrate > 1 ? (ja ? "上昇中" : "climbing") : p.vrate < -1 ? (ja ? "降下中" : "descending") : ja ? "水平飛行" : "level",
      // 出発地から何 km 来たか（まっすぐ測った距離）
      flownKm: p.route?.fromAirport ? Math.round(distanceKm(p.route.fromAirport.lat, p.route.fromAirport.lon, p.lat, p.lon)) : null,
    },
    route: p.route
      ? {
          from: p.route.fromAirport ? ap(p.route.fromAirport) : p.route.from,
          to: p.route.toAirport ? ap(p.route.toAirport) : p.route.to,
          // 行き先までの残り（まっすぐ測った距離）
          remainingKm: to ? Math.round(distanceKm(to.lat, to.lon, p.lat, p.lon)) : null,
        }
      : null,
    weatherAtDestination: p.weather
      ? {
          observedAtUtc: p.weather.time.slice(0, 16).replace("T", " "),
          sky: weatherWord(p.weather, lang),
          temperatureC: p.weather.tempC,
          windMs: p.weather.windMs,
          windFrom: p.weather.windDir != null ? compass(p.weather.windDir, lang) : null,
          visibilityKm: p.weather.visKm,
        }
      : null,
  };
}

const SYSTEM: Record<Lang, string> = {
  ja: `あなたは、地球儀の上で選ばれた飛行機を紹介する案内役です。
- 渡された facts（OpenSky の位置、経路と機種のデータ、行き先の空港で観測した天気から、コードで出した事実）だけをもとに書く。facts にないこと（乗客の数・遅れ・到着時刻など）は書かない
- 数字は facts にある数字をそのまま使う。計算し直したり、新しい数字を作ったりしない（「約」をつけるのはよい）
- 経路は、データベースに登録された便の経路なので、「〜行きの便として登録されている」くらいの言い方にする
- 3〜4文。1文目で「どこからどこへ向かう、何という便か」、次に機種と今の高さ・速さ、最後に行き先と行き先の天気
- やさしい日本語で`,
  en: `You introduce an airplane someone picked on a globe.
- Write only from the facts given (computed by code from OpenSky positions, route and aircraft databases, and the weather observed at the destination airport). Do not add anything not in the facts (passengers, delays, arrival time).
- Use numbers exactly as they appear in the facts. Do not recalculate or invent numbers ("about" is fine).
- The route comes from a database of registered routes; say it is "listed as a flight to ...".
- 3-4 sentences: which flight from where to where, the aircraft with its current altitude and speed, then the destination and its weather.
- Plain English.`,
};

export async function explain(p: Flight, lang: Lang): Promise<{ text: string; unmatched: string[]; facts: ReturnType<typeof factsFor> }> {
  const facts = factsFor(p, lang);
  const text = await generateText({
    label: "plane-overhead-guide/explain",
    system: SYSTEM[lang],
    prompt: `${lang === "ja" ? "日本語で書いてください。" : "Write in English."}\nfacts:\n${JSON.stringify(facts, null, 1)}`,
    maxTokens: 600,
  });
  return { text, unmatched: unmatchedNumbers(text, facts), facts };
}

/** 文章の数字が facts にあるか（年号・10以下の整数・時刻は除く） */
export function unmatchedNumbers(text: string, facts: object): string[] {
  text = text.replace(/\d{4}-\d{2}-\d{2}(?:[ T]\d{2}:\d{2}Z?)?/g, " ").replace(/\b\d{1,2}:\d{2}\b/g, " ");
  const allowed = extractNumbers(JSON.stringify(facts)).map((n) => n.value);
  for (const v of [...allowed]) allowed.push(-v);
  return checkNumbers(text, allowed, { relTol: 0.01, ignore: (n) => ignoreYears(n) || (Number.isInteger(n.value) && Math.abs(n.value) <= 10) }).unmatched.map((n) => n.raw);
}
