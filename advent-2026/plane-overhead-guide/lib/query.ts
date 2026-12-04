// 全部の飛行機についての質問（AI）。「19時ごろ羽田を出た飛行機はどれ？」
// 1. AI が質問を「探す条件」に直す（出発地・行き先・航空会社・機種・高さ・速さ・出発時刻ごろ・地域）
// 2. 条件に合う飛行機は、コードが世界の一覧から選ぶ（AI には選ばせない）。空港・航空会社・機種の名前は、手元の表で確かめて直す
// 3. AI が、選んだ結果（数・例）だけをもとに解説を書く。数字は照合する
import { checkNumbers, extractNumbers, generateObject, generateText, ignoreYears } from "@advent/ai";
import { z } from "zod";
import { distanceKm } from "./geo.js";
import { live } from "./live.js";
import { AIRLINES, AIRPORTS } from "./tables.gen.js";
import { resolveTypes } from "./types.js";
import { world, type WorldPlane } from "./world.js";

export type Lang = "ja" | "en";

// ---------- 1. 質問 → 探す条件 ----------
// 返す形の説明は、その言語で書く（Day09：説明が日本語だと、英語の画面でも日本語で書いた）
const conditionSchema = (lang: Lang) => {
  const ja = lang === "ja";
  const s = (j: string, e: string) => (ja ? j : e);
  return z.object({
    from: z.array(z.string()).describe(s("出発地。空港の IATA（HND）か ICAO（RJTT）のコード、または都市名・国名。なければ空", "Origins: airport IATA (HND) or ICAO (RJTT) codes, or city/country names. Empty if none")),
    to: z.array(z.string()).describe(s("行き先。from と同じ書き方。なければ空", "Destinations, same format as from. Empty if none")),
    airlines: z.array(z.string()).describe(s("航空会社。ICAO の3文字のコード（JAL・ANA）か名前。なければ空", "Airlines: ICAO 3-letter codes (JAL, ANA) or names. Empty if none")),
    aircraft: z.array(z.string()).describe(s("機種。ICAO の機種コード（A388・B789）か名前（A380・787）。なければ空", "Aircraft types: ICAO type codes (A388, B789) or names (A380, 787). Empty if none")),
    minAltitudeM: z.number().nullable().describe(s("高さの下限（m）", "Minimum altitude (m)")),
    maxAltitudeM: z.number().nullable().describe(s("高さの上限（m）", "Maximum altitude (m)")),
    minSpeedKmh: z.number().nullable().describe(s("速さの下限（km/h）", "Minimum speed (km/h)")),
    departedAfter: z.string().nullable().describe(s("出発時刻（推定）の範囲の始まり。日本時間の HH:MM（例 19:00）", "Start of the (estimated) departure time window, Japan time HH:MM (e.g. 19:00)")),
    departedBefore: z.string().nullable().describe(s("出発時刻（推定）の範囲の終わり。日本時間の HH:MM", "End of the (estimated) departure time window, Japan time HH:MM")),
    area: z
      .object({ latMin: z.number(), latMax: z.number(), lonMin: z.number(), lonMax: z.number() })
      .nullable()
      .describe(s("「日本の上空」のように今いる地域で絞るときの範囲（緯度・経度）", "Area the aircraft is currently over (lat/lon box), e.g. 'over Japan'")),
    sort: z.enum(["none", "highest", "lowest", "fastest", "longest", "shortest"]).describe(s("並べ方（高い順・低い順・速い順・長い経路・短い経路）", "Sort order")),
    understood: z.string().describe(s("どう理解したかを、短い日本語で1文", "How you understood the question, one short sentence")),
  });
};
export type Condition = z.infer<ReturnType<typeof conditionSchema>>;

const PARSE_SYSTEM: Record<Lang, string> = {
  ja: `世界中を今飛んでいる飛行機の一覧を探すために、利用者の質問を「探す条件」に直します。
- 質問に出てこない条件は、空・null にする。勝手に条件を足さない
- 空港は IATA か ICAO のコードで書く（羽田 → HND、成田 → NRT、関西 → KIX、ロンドン・ヒースロー → LHR）。「東京」のような都市名は、その都市の空港をすべて書く（東京 → HND, NRT）。国なら国名をそのまま書く（例：アメリカ）
- 「何時ごろ出発した」は departedAfter・departedBefore に日本時間で（「19時ごろ」→ 18:30〜19:30）
- 「今」の日本時間は渡す。日付は気にしない`,
  en: `Convert the user's question into search conditions over the list of aircraft flying worldwide right now.
- Leave conditions not in the question empty/null. Do not add conditions.
- Write airports as IATA or ICAO codes (Haneda → HND, Heathrow → LHR). For a city, list all its airports (London → LHR, LGW, STN, LCY, LTN). For a country, write the country name.
- "Departed around 7 pm" → departedAfter/departedBefore in Japan time (18:30–19:30).
- The current Japan time is given. Ignore dates.`,
};

// ---------- 2. 条件を手元の表で確かめて、飛行機を選ぶ ----------
const COUNTRY: Record<string, string> = { 日本: "JP", japan: "JP", アメリカ: "US", 米国: "US", "united states": "US", usa: "US", 中国: "CN", china: "CN", 韓国: "KR", korea: "KR", "south korea": "KR", 台湾: "TW", taiwan: "TW", イギリス: "GB", 英国: "GB", uk: "GB", "united kingdom": "GB", フランス: "FR", france: "FR", ドイツ: "DE", germany: "DE", オーストラリア: "AU", australia: "AU", カナダ: "CA", canada: "CA", シンガポール: "SG", singapore: "SG", タイ: "TH", thailand: "TH", インド: "IN", india: "IN", 香港: "HK", "hong kong": "HK" };
const IATA = new Map(Object.entries(AIRPORTS).flatMap(([icao, a]) => (a.iata ? [[a.iata, icao] as const] : [])));

/** 空港の書き方（コード・都市名・国名）を、ICAO のコードの集まりか国コードに直す */
function resolvePlaces(xs: string[]): { airports: Set<string>; countries: Set<string>; names: string[] } {
  const airports = new Set<string>(),
    countries = new Set<string>(),
    names: string[] = [];
  for (const raw of xs) {
    const x = raw.trim();
    const up = x.toUpperCase();
    if (/^[A-Z]{4}$/.test(up) && AIRPORTS[up]) airports.add(up);
    else if (/^[A-Z]{3}$/.test(up) && IATA.has(up)) airports.add(IATA.get(up)!);
    else if (COUNTRY[x.toLowerCase()] || COUNTRY[x]) countries.add(COUNTRY[x.toLowerCase()] ?? COUNTRY[x]);
    else {
      // 都市名・空港名で探す（大・中の空港だけ）
      const low = x.toLowerCase();
      for (const [icao, a] of Object.entries(AIRPORTS)) if (a.iata && (a.city.toLowerCase() === low || a.ja === x || a.ja?.startsWith(x))) airports.add(icao);
    }
  }
  for (const c of airports) names.push(AIRPORTS[c].ja ?? AIRPORTS[c].name);
  return { airports, countries, names: [...names, ...countries] };
}

function resolveAirlines(xs: string[]): Set<string> {
  const out = new Set<string>();
  for (const raw of xs) {
    const up = raw.trim().toUpperCase();
    if (/^[A-Z]{3}$/.test(up) && AIRLINES[up]) out.add(up);
    else for (const [code, a] of Object.entries(AIRLINES)) if (a.ja === raw.trim() || a.en?.toUpperCase() === up) out.add(code);
  }
  return out;
}

const hhmm = (s: string | null) => {
  const m = s?.match(/^(\d{1,2}):(\d{2})$/);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};
/** UNIX 秒 → 日本時間の 0:00 からの分 */
const jstMinutes = (t: number) => Math.floor(((t + 9 * 3600) % 86400) / 60);
const jstText = (t: number) => `${String(Math.floor(jstMinutes(t) / 60)).padStart(2, "0")}:${String(jstMinutes(t) % 60).padStart(2, "0")}`;

export interface Match {
  icao24: string;
  callsign: string;
  from: string | null;
  to: string | null;
  altM: number | null;
  speedKmh: number | null;
  /** 出発時刻（推定。UNIX 秒）：出発地から来た距離 ÷ 今の速さ。離陸・上昇・遠回りの分だけ実際より遅く出る */
  estDeparted: number | null;
  routeKm: number | null;
}

export function select(planes: WorldPlane[], routes: Record<string, [string, string]>, time: number, c: Condition) {
  const from = resolvePlaces(c.from),
    to = resolvePlaces(c.to);
  const airlines = resolveAirlines(c.airlines);
  const types = resolveTypes(c.aircraft);
  const after = hhmm(c.departedAfter),
    before = hhmm(c.departedBefore);
  const inPlace = (icao: string | null, p: ReturnType<typeof resolvePlaces>) => !!icao && (p.airports.has(icao) || p.countries.has(AIRPORTS[icao]?.country ?? ""));
  const matches: Match[] = [];
  for (const [icao24, callsign, lat, lon, altM, , speedKmh, , typecode] of planes) {
    const rt = routes[icao24];
    const [f, t] = rt ?? [null, null];
    if ((c.from.length && !inPlace(f, from)) || (c.to.length && !inPlace(t, to))) continue;
    if (airlines.size && !airlines.has(callsign.slice(0, 3))) continue;
    if (types.size && !types.has(typecode ?? "")) continue;
    if (c.minAltitudeM != null && (altM == null || altM < c.minAltitudeM)) continue;
    if (c.maxAltitudeM != null && (altM == null || altM > c.maxAltitudeM)) continue;
    if (c.minSpeedKmh != null && (speedKmh == null || speedKmh < c.minSpeedKmh)) continue;
    if (c.area && (lat < c.area.latMin || lat > c.area.latMax || lon < c.area.lonMin || lon > c.area.lonMax)) continue;
    const fa = f ? AIRPORTS[f] : null,
      ta = t ? AIRPORTS[t] : null;
    const flown = fa ? distanceKm(fa.lat, fa.lon, lat, lon) : null;
    const estDeparted = flown != null && speedKmh && speedKmh > 200 ? time - (flown / speedKmh) * 3600 : null;
    if (after != null || before != null) {
      if (estDeparted == null) continue;
      const m = jstMinutes(estDeparted);
      if (after != null && m < after) continue;
      if (before != null && m > before) continue;
    }
    matches.push({ icao24, callsign, from: f, to: t, altM, speedKmh, estDeparted, routeKm: fa && ta ? distanceKm(fa.lat, fa.lon, ta.lat, ta.lon) : null });
  }
  const by: Record<Condition["sort"], (a: Match, b: Match) => number> = {
    none: () => 0,
    highest: (a, b) => (b.altM ?? -1) - (a.altM ?? -1),
    lowest: (a, b) => (a.altM ?? 1e9) - (b.altM ?? 1e9),
    fastest: (a, b) => (b.speedKmh ?? -1) - (a.speedKmh ?? -1),
    longest: (a, b) => (b.routeKm ?? -1) - (a.routeKm ?? -1),
    shortest: (a, b) => (a.routeKm ?? 1e9) - (b.routeKm ?? 1e9),
  };
  matches.sort(by[c.sort]);
  return { matches, resolved: { from: from.names, to: to.names, airlines: [...airlines], aircraft: [...types] } };
}

// ---------- 3. 結果の解説 ----------
const ANSWER_SYSTEM: Record<Lang, string> = {
  ja: `あなたは、世界中を飛んでいる飛行機の地図の案内役です。利用者の質問に、渡された facts（コードが世界の一覧から選んだ結果）だけで答えます。
- 数字は facts にある数字をそのまま使う。数え直したり、新しい数字を作ったりしない（「約」をつけるのはよい）
- 出発時刻は推定（出発地から来た距離 ÷ 今の速さ）なので、使うときは「推定」と書く
- 経路は登録されたデータなので、「〜行きとして登録されている便」くらいの言い方にする
- matchedCount が 0 なら、見つからなかったと言い、条件（understood）を短く添える
- 位置は positions の時刻のもの。地球儀全体（world）は数時間前の位置なので、ageMinutes が 30 を超えるときは「○時間前の位置で」と添える
- 地球儀で金色にした、と最後に添える
- 3〜5文。やさしい日本語で。箇条書きにしない`,
  en: `You guide a map of aircraft flying worldwide. Answer the user's question using only the facts given (the result code selected from the worldwide list).
- Use numbers exactly as in the facts. Do not recount or invent numbers ("about" is fine).
- Departure times are estimates (distance from the origin ÷ current speed); say "estimated" when you use them.
- Routes come from a database of registered routes; say "listed as a flight to ...".
- If matchedCount is 0, say none were found and briefly restate the understood condition.
- Positions are as of the times in "positions". The worldwide list (world) is hours old; if its ageMinutes is over 30, mention that the positions are from that many hours ago.
- End by saying they are highlighted in gold on the globe.
- 3-5 sentences. Plain English. No bullet points.`,
};

export function unmatchedNumbers(text: string, facts: object): string[] {
  // 時刻（19:05）と日付は照合しない
  text = text.replace(/\d{4}-\d{2}-\d{2}(?:[ T]\d{2}:\d{2}Z?)?/g, " ").replace(/\b\d{1,2}:\d{2}\b/g, " ");
  const allowed = extractNumbers(JSON.stringify(facts)).map((n) => n.value);
  for (const v of [...allowed]) allowed.push(-v);
  return checkNumbers(text, allowed, { relTol: 0.01, ignore: (n) => ignoreYears(n) || (Number.isInteger(n.value) && Math.abs(n.value) <= 10) }).unmatched.map((n) => n.raw);
}

export interface Answer {
  question: string;
  understood: string;
  condition: Condition;
  resolved: ReturnType<typeof select>["resolved"];
  /** 合った飛行機の icao24（画面で金色にする）。多すぎるときは先頭の 500 機 */
  icao24s: string[];
  count: number;
  /** 例（画面の一覧に出す） */
  examples: (Match & { fromName: string | null; toName: string | null; estDepartedJst: string | null })[];
  text: string;
  unmatchedNumbers: string[];
  time: number;
}

/** near：見ているところ（拡大しているとき）。そのまわりは今の位置（lib/live.ts）、ほかは地球儀全体の位置（数時間前）から探す */
export async function ask(question: string, lang: Lang, near?: { lat: number; lon: number }): Promise<Answer> {
  const [w, l] = await Promise.all([world(), near ? live(near.lat, near.lon).catch(() => null) : null]);
  const nowS = Math.round(Date.now() / 1000);
  const nowJst = jstText(nowS);
  const condition = await generateObject({
    label: "plane-overhead-guide/parse",
    system: PARSE_SYSTEM[lang],
    prompt: `${lang === "ja" ? "今の日本時間" : "Current Japan time"}: ${nowJst}\n${lang === "ja" ? "質問" : "Question"}: ${question.slice(0, 300)}`,
    schema: conditionSchema(lang),
    maxTokens: 800,
  });
  // 今の位置があるところは、それを使う（地球儀全体の位置のうち、その円の中のものは除く）
  const inLive = (lat: number, lon: number) => !!l && distanceKm(l.center[0], l.center[1], lat, lon) <= l.radiusKm;
  const liveHex = new Set(l?.planes.map((p) => p[0]) ?? []);
  const rest = w.planes.filter((p) => !liveHex.has(p[0]) && !inLive(p[2], p[3]));
  const a = l ? select(l.planes, l.routes, l.time, condition) : null;
  const b = select(rest, w.routes, w.time, condition);
  const matches = [...(a?.matches ?? []), ...b.matches];
  const resolved = b.resolved;
  const name = (icao: string | null) => (icao && AIRPORTS[icao] ? ((lang === "ja" ? AIRPORTS[icao].ja : undefined) ?? AIRPORTS[icao].name) : icao);
  const examples = matches.slice(0, 8).map((m) => ({ ...m, fromName: name(m.from), toName: name(m.to), estDepartedJst: m.estDeparted ? jstText(m.estDeparted) : null }));
  const facts = {
    question,
    nowJapanTime: nowJst,
    understood: condition.understood,
    resolvedConditions: resolved,
    positions: {
      world: { takenAtJapanTime: jstText(w.time), ageMinutes: Math.round((nowS - w.time) / 60), aircraft: rest.length },
      ...(l ? { liveAroundView: { takenAtJapanTime: jstText(l.time), radiusKm: l.radiusKm, aircraft: l.planes.length } } : {}),
    },
    matchedCount: matches.length,
    examples: examples.map((e) => ({
      flight: e.callsign,
      from: e.fromName,
      to: e.toName,
      altitudeM: e.altM != null ? Math.round(e.altM) : null,
      speedKmh: e.speedKmh,
      estimatedDepartureJapanTime: e.estDepartedJst,
      routeKm: e.routeKm != null ? Math.round(e.routeKm) : null,
    })),
  };
  const text = await generateText({
    label: "plane-overhead-guide/answer",
    system: ANSWER_SYSTEM[lang],
    prompt: `${lang === "ja" ? "日本語で答えてください。" : "Answer in English."}\nfacts:\n${JSON.stringify(facts, null, 1)}`,
    maxTokens: 700,
  });
  return {
    question,
    understood: condition.understood,
    condition,
    resolved,
    icao24s: matches.slice(0, 500).map((m) => m.icao24),
    count: matches.length,
    examples,
    text,
    unmatchedNumbers: unmatchedNumbers(text, facts),
    time: l?.time ?? w.time,
  };
}
