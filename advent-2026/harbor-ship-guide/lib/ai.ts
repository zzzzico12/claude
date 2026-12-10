// AI（Claude）の2つの仕事。数字はコードが出し、AI には説明だけをさせる。文章の数字はデータと照合する
// 1. 質問で探す（ask）：質問を「探す条件」に直す → 条件に合う船はコードが選ぶ → 選んだ結果だけをもとに説明
// 2. この船のこと（explainShip）：1隻のデータ（種類・大きさ・どこから来てどこへ・届け出の代理店）だけから説明
import { checkNumbers, extractNumbers, generateObject, generateText, ignoreYears } from "@advent/ai";
import { z } from "zod";
import { CATEGORY, countryJa, navStatus, typeName, type Category } from "./ais.js";
import { bearingDeg, dirJa, distanceKm, knToKmh } from "./geo.js";
import { HttpError } from "./http.js";
import { findPorts, portName, ports } from "./ports.js";
import { allShips, type Ship } from "./ships.js";

export interface Viewpoint {
  lat: number;
  lon: number;
  name: string;
  /** その場所の港のコード（「この港」） */
  port?: string;
}

const CATS = Object.keys(CATEGORY) as [Category, ...Category[]];
const hhmm = new Intl.DateTimeFormat("ja-JP", { timeZone: "Europe/Helsinki", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
const helsinki = (t: number | null | undefined) => (t ? `${hhmm.format(t)}（現地）` : null);

/** 文章の数字を facts と照合する。年と、10 以下の整数（「2隻」など）は数えない */
function unmatched(text: string, facts: unknown): string[] {
  const allowed = extractNumbers(JSON.stringify(facts)).map((n) => n.value);
  return checkNumbers(text, allowed, { relTol: 0.02, ignore: (n) => ignoreYears(n) || (Number.isInteger(n.value) && Math.abs(n.value) <= 10) }).unmatched.map((n) => n.raw);
}

/** 1隻を、AI に渡すことばのデータに */
function facts(s: Ship, vp: Viewpoint) {
  const d = distanceKm(vp.lat, vp.lon, s.lat, s.lon);
  const c = s.call;
  return {
    name: s.name,
    kind: `${CATEGORY[s.cat].ja}（${typeName(s.type)}）`,
    flag: countryJa(s.flag),
    lengthM: s.lengthM,
    widthM: s.widthM,
    draughtM: s.draughtM,
    status: navStatus(s.nav).ja,
    speedKnots: Math.round(s.sog * 10) / 10,
    speedKmh: Math.round(knToKmh(s.sog)),
    fromViewpoint: `${vp.name}から${dirJa(bearingDeg(vp.lat, vp.lon, s.lat, s.lon))}へ ${Math.round(d * 10) / 10} km`,
    from: portName(s.from),
    to: portName(s.to),
    routeSource: s.routeSource === "portcall" ? "港への入港の届け出（公式）" : s.routeSource === "ais" ? "船が自分で送っている行き先（手入力）" : null,
    portCall: c
      ? {
          state: { in: "港に停泊中", to: "港へ向かっている", left: "港を出たところ" }[c.state],
          port: portName(c.port),
          previousPort: portName(c.prev),
          nextPort: portName(c.next),
          arrivalPlanned: helsinki(c.eta),
          arrived: helsinki(c.ata),
          departurePlanned: helsinki(c.etd),
          departed: helsinki(c.atd),
          berth: c.berth,
          agent: c.agent,
        }
      : null,
    destinationTextSentByShip: s.destRaw,
  };
}

// ---------- 2. この船のこと ----------
const EXPLAIN_SYSTEM = `あなたは港の案内役です。港で見えている1隻の船について、渡したデータ（facts）だけを使って、どんな船で、今何をしているところかを説明します。
- 船の種類から分かる一般的な役目（例：客船・フェリーは人と車を運ぶ、タグボートは大きな船を押して岸壁につける）は書いてよい。この船だけのこと（歴史・持ち主・積み荷）は、facts にないことは書かない
- 「どこから来てどこへ行くか」は facts の from・to・portCall を使う。routeSource が「船が自分で送っている行き先」のときは、手入力なので古いこともあると一言添える
- 数字（長さ・速さ・距離・時刻）は facts のものをそのまま使う。新しい数字を作らない
- 3〜4文。やさしい日本語で。見出し・箇条書きは使わない。画面はふつうの文として出すので、Markdown の記号（**、#、- など）は使わない`;

export async function explainShip(mmsi: number, vp: Viewpoint): Promise<{ text: string; unmatched: string[] }> {
  const { ships } = await allShips();
  const s = ships.find((x) => x.mmsi === mmsi);
  if (!s) throw new HttpError(404, "その船は今見つかりません（位置が古くなったのかもしれません）");
  const f = facts(s, vp);
  const text = await generateText({ label: "harbor-ship-guide/explain", system: EXPLAIN_SYSTEM, prompt: `facts:\n${JSON.stringify(f, null, 1)}`, maxTokens: 600 });
  return { text, unmatched: unmatched(text, f) };
}

// ---------- 1. 質問で探す ----------
const conditionSchema = z.object({
  to: z.array(z.string()).describe("行き先の港。港の名前（英語・日本語）か港のコード（FIHEL・EETLL）。なければ空"),
  toCountries: z.array(z.string()).describe("行き先の国。ISO の2文字（RU・EE・SE・DE）。「ロシアの港へ」など。なければ空"),
  from: z.array(z.string()).describe("来たところ（前の港）。to と同じ書き方。なければ空"),
  inPort: z.array(z.string()).describe("今停泊している港。「ヘルシンキに停泊している」「この港にいる」など。to と同じ書き方。なければ空"),
  categories: z.array(z.enum(CATS)).describe("船の種類。passenger＝客船・フェリー、cargo＝貨物船、tanker＝タンカー、tug＝タグボート・水先案内、fast＝高速船、fishing＝漁船、leisure＝ヨット・遊覧、official＝軍・救助・公用、other＝その他。なければ空"),
  flags: z.array(z.string()).describe("船の国（旗国）。ISO の2文字。「フィンランドの船」など。なければ空"),
  minLengthM: z.number().nullable().describe("全長の下限（m）"),
  maxLengthM: z.number().nullable().describe("全長の上限（m）"),
  moving: z.enum(["any", "moving", "stopped"]).describe("動いている船だけ（moving）、止まっている船だけ（stopped）、どちらでも（any）"),
  nearKm: z.number().nullable().describe("見ている場所からの距離の上限（km）。「近く」「ここから見える」なら 12。言われなければ null"),
  sort: z.enum(["nearest", "largest", "smallest", "fastest", "soonest"]).describe("並べ方。近い順・大きい順・小さい順・速い順・着く予定が早い順。言われなければ nearest"),
  understood: z.string().describe("どう理解したかを、短い日本語で1文"),
});
export type Condition = z.infer<typeof conditionSchema>;

const PARSE_SYSTEM = `フィンランドの海を今走っている船の一覧を探すために、利用者の質問を「探す条件」に直します。
- 質問に出てこない条件は、空・null・any にする。勝手に条件を足さない
- 港は名前かコードで書く（ヘルシンキ → FIHEL、タリン → EETLL、ストックホルム → SESTO、サンクトペテルブルク → RULED）。「この港」「ここ」は、見ている場所の港（viewpoint.port）
- 「近く」「ここから見える」は nearKm を 12 にする`;

const portSet = (xs: string[], vp: Viewpoint) => new Set(xs.flatMap((x) => (/^(この港|ここ|this)$/i.test(x.trim()) && vp.port ? [vp.port] : findPorts(x))));

export function filterShips(ships: Ship[], c: Condition, vp: Viewpoint, now = Date.now()): Ship[] {
  const to = portSet(c.to, vp),
    from = portSet(c.from, vp),
    inPort = portSet(c.inPort, vp);
  const toCc = new Set(c.toCountries.map((x) => x.toUpperCase()));
  const flags = new Set(c.flags.map((x) => x.toUpperCase()));
  const cats = new Set(c.categories);
  const dist = (s: Ship) => distanceKm(vp.lat, vp.lon, s.lat, s.lon);
  /** 港にいる：届け出で停泊中、または止まっていて港から 10 km 以内 */
  const isIn = (s: Ship, set: Set<string>) => {
    if (s.call?.state === "in" && set.has(s.call.port)) return true;
    if (s.sog >= 0.5) return false;
    for (const code of set) {
      const r = ports()[code];
      if (r?.[2] != null && r[3] != null && distanceKm(s.lat, s.lon, r[2], r[3]) < 10) return true;
    }
    return false;
  };
  const out = ships.filter((s) => {
    if ((c.to.length || c.toCountries.length) && !((s.to && (to.has(s.to) || toCc.has(s.to.slice(0, 2)))) || (s.destCode && (to.has(s.destCode) || toCc.has(s.destCode.slice(0, 2)))))) return false;
    if (c.from.length && !(s.from && from.has(s.from))) return false;
    if (c.inPort.length && !isIn(s, inPort)) return false;
    if (cats.size && !cats.has(s.cat)) return false;
    if (flags.size && !(s.flag && flags.has(s.flag))) return false;
    if (c.minLengthM != null && !(s.lengthM != null && s.lengthM >= c.minLengthM)) return false;
    if (c.maxLengthM != null && !(s.lengthM != null && s.lengthM <= c.maxLengthM)) return false;
    if (c.moving === "moving" && s.sog < 0.5) return false;
    if (c.moving === "stopped" && s.sog >= 0.5) return false;
    if (c.nearKm != null && dist(s) > c.nearKm) return false;
    return true;
  });
  const eta = (s: Ship) => (s.call?.state === "to" ? s.call.eta : s.aisEta && s.aisEta > now - 86400_000 ? s.aisEta : null) ?? Infinity;
  const by: Record<Condition["sort"], (a: Ship, b: Ship) => number> = {
    nearest: (a, b) => dist(a) - dist(b),
    largest: (a, b) => (b.lengthM ?? -1) - (a.lengthM ?? -1),
    smallest: (a, b) => (a.lengthM ?? Infinity) - (b.lengthM ?? Infinity),
    fastest: (a, b) => b.sog - a.sog,
    soonest: (a, b) => eta(a) - eta(b),
  };
  return out.sort(by[c.sort]);
}

const ANSWER_SYSTEM = `あなたは港の案内役です。利用者の質問に、コードが選んだ船の結果（count と examples）だけを使って答えます。
- count（見つかった船の数）と examples（上から並べ方の順に最大8隻）にあることだけを書く。examples にない船のことは書かない
- 0隻なら、そう伝え、条件をゆるめる例を1つ出す
- 船の行き先が「船が自分で送っている行き先」のものは、手入力なので古いこともある
- 数字はデータのものをそのまま使う。新しい数字を作らない
- 2〜4文。やさしい日本語で。見出し・箇条書きは使わない。画面はふつうの文として出すので、Markdown の記号（**、#、- など）は使わない`;

export interface Answer {
  understood: string;
  condition: Condition;
  count: number;
  mmsis: number[];
  text: string;
  unmatchedNumbers: string[];
}

export async function ask(question: string, vp: Viewpoint): Promise<Answer> {
  const now = Date.now();
  const [{ ships }, condition] = await Promise.all([
    allShips(),
    generateObject({
      label: "harbor-ship-guide/ask-parse",
      system: PARSE_SYSTEM,
      prompt: `viewpoint: ${JSON.stringify(vp)}\n質問：${question}`,
      schema: conditionSchema,
      maxTokens: 800,
    }),
  ]);
  const found = filterShips(ships, condition, vp, now);
  const data = { question, viewpoint: vp.name, understood: condition.understood, sort: condition.sort, count: found.length, examples: found.slice(0, 8).map((s) => facts(s, vp)) };
  const text = await generateText({ label: "harbor-ship-guide/ask-answer", system: ANSWER_SYSTEM, prompt: `結果:\n${JSON.stringify(data, null, 1)}`, maxTokens: 600 });
  return { understood: condition.understood, condition, count: found.length, mmsis: found.slice(0, 60).map((s) => s.mmsi), text, unmatchedNumbers: unmatched(text, data) };
}
