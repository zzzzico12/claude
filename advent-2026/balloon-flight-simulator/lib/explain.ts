// 風船の旅の解説（AI）。軌跡はサーバーで計算し直し（画面から送られた数字は使わない）、通った場所の名前は Nominatim で調べる
// AI には、計算した結果（facts）だけから旅の様子を書かせる。数字は照合する
import { checkNumbers, extractNumbers, generateText, ignoreYears } from "@advent/ai";
import type { Store } from "@advent/store";
import { dirJa, distAz, simulate, WEATHER_BALLOON, type Flight, type Pt } from "./sim.js";
import { elevations, WindField } from "./wind.js";

const UA = "advent26-balloon-flight-simulator/0.1 (https://github.com/zzzzico12/claude)";
let lastCall = 0;

/** 場所の名前（日本語。市区町村・都道府県・国）。海の上など名前がないときは null。1秒に1回まで・30日キャッシュ */
export async function placeName(store: Store, lat: number, lon: number): Promise<string | null> {
  const key = `balloon-flight-simulator:geo:v2:${lat.toFixed(2)},${lon.toFixed(2)}`;
  const c = await store.get(key);
  if (c != null) return c === "" ? null : c;
  const wait = lastCall + 1100 - Date.now();
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  lastCall = Date.now();
  // 応答が遅いときは 8 秒であきらめて「名前なし」にする（キャッシュはしない）
  const res = await fetch(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat.toFixed(4)}&lon=${lon.toFixed(4)}&zoom=10&accept-language=ja`, {
    headers: { "User-Agent": UA },
    signal: AbortSignal.timeout(8_000),
  }).catch(() => null);
  if (!res?.ok) return null;
  const j = (await res.json()) as { error?: string; address?: Record<string, string> };
  let name: string | null = null;
  if (!j.error && j.address) {
    const a = j.address;
    const city = a.city ?? a.town ?? a.village ?? a.county ?? a.municipality ?? "";
    const region = a.province ?? a.state ?? a.region ?? "";
    // 日本の中は「茨城県鹿嶋市」、外国は「アメリカ合衆国 カリフォルニア州 …」
    const parts = (a.country_code === "jp" ? [region, city] : [a.country, region, city]).filter((v, i, arr) => v && arr.indexOf(v) === i);
    name = parts.join(a.country_code === "jp" ? "" : " ") || null;
  }
  await store.set(key, name ?? "", 30 * 24 * 3600);
  return name;
}

const SYSTEM = `あなたは、気象観測の気球の旅を語る案内人です。計算した軌跡のデータ（facts）だけを使って、放してから落ちるまでの旅を語ります。
- 流れ：どこから放し、どちらへ流され、どのあたりで割れ、どこに落ちたか。いちばん速く流されたところ（ジェット気流など、上空の強い風）にも触れる
- 場所の名前は facts の place だけを使う。place が null のところは「海の上」と書く。地名を新しく作らない
- 数字は facts のものをそのまま使う（高さは m、距離は km、時間は分、速さは m/s か km/h のどちらか facts にあるもの）。新しい数字を作らない
- これは予報の風での計算で、実際の風船はずれることを最後に一言
- 4〜6文。やさしい日本語で。見出し・箇条書きは使わない`;

const jst = (t: number) => new Date(t + 9 * 3600_000).toISOString().slice(11, 16);

export async function explainFlight(store: Store, lat: number, lon: number, t: number): Promise<{ text: string; unmatched: string[]; flight: Flight }> {
  const field = new WindField({ kind: "forecast" });
  const [g] = await elevations([lat], [lon]);
  const f = await simulate(field, { lat, lon, alt: g, t }, WEATHER_BALLOON, { ground: elevations });
  const from = (p: Pt) => distAz(f.launch.lat, f.launch.lon, p.lat, p.lon);
  const km = (m: number) => Math.round(m / 1000);
  const min = (p: Pt) => Math.round((p.t - f.launch.t) / 60_000);
  // 途中の場所：30 分ごと
  const along: Pt[] = [];
  for (let m = 30; m < min(f.landing); m += 30) along.push(f.pts[Math.round((m * 60) / 10)] ?? f.landing);
  const pt = async (p: Pt, extra: Record<string, unknown> = {}) => ({
    place: await placeName(store, p.lat, p.lon),
    minutesAfterLaunch: min(p),
    altitudeM: Math.round(p.alt / 100) * 100,
    distanceFromLaunchKm: km(from(p).dist),
    directionFromLaunch: dirJa(from(p).az),
    ...extra,
  });
  const facts = {
    balloon: { ascentMps: WEATHER_BALLOON.ascent, burstAltitudeM: WEATHER_BALLOON.burst, descentNearGroundMps: WEATHER_BALLOON.descent },
    launch: { place: await placeName(store, lat, lon), timeJst: jst(f.launch.t), groundAltitudeM: Math.round(f.launch.alt) },
    along: [] as Awaited<ReturnType<typeof pt>>[],
    burst: await pt(f.burst),
    fastestWind: await pt(f.fastest, { windSpeedMps: Math.round(f.fastest.speed), windSpeedKmh: Math.round(f.fastest.speed * 3.6) }),
    landing: await pt(f.landing, { timeJst: jst(f.landing.t) }),
    totalMinutes: min(f.landing),
  };
  // Nominatim は1秒に1回なので、順番に
  for (const p of along) facts.along.push(await pt(p));
  const text = await generateText({ label: "balloon-flight-simulator/explain", system: SYSTEM, prompt: `facts:\n${JSON.stringify(facts, null, 1)}`, maxTokens: 800 });
  const allowed = extractNumbers(JSON.stringify(facts)).map((n) => n.value);
  const unmatched = checkNumbers(text, allowed, { relTol: 0.02, ignore: (n) => ignoreYears(n) || (Number.isInteger(n.value) && Math.abs(n.value) <= 10) }).unmatched.map((n) => n.raw);
  return { text, unmatched, flight: f };
}
