// 実況の生成：最適化のルートの主な到着地点について、地名・現地時刻・天気・配った人数などの事実をコードで作り、
// Claude に短い実況を書かせる。数字・地名・天気の言葉は事実と照合し（lib/commentary.ts の checkComment）、合わない文は出さない
//
// 選ぶ地点：最初と最後・タイムゾーンごとの最初・子どもの多い地点・雪の地点・日本でいちばん子どもの多い地点・配った割合の節目
// 使い方：pnpm commentary   → public/data/commentary.json
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { z } from "zod";
import { checkNumbers, generateObject, resolveModel } from "@advent/ai";
import { checkComment, people, type CommentaryFile, type CommentLine } from "../lib/commentary.js";
import { hourIndex, localClock, placeName, timeline, type RouteFile, type StopsFile, type WeatherFile } from "../lib/data.js";
import { isSnow, weatherJa } from "../lib/weather.js";

const dir = new URL("../public/data/", import.meta.url);
const sf: StopsFile = JSON.parse(readFileSync(new URL("stops.json", dir), "utf8"));
const rf: RouteFile = JSON.parse(readFileSync(new URL("route.json", dir), "utf8"));
const wf: WeatherFile | null = existsSync(new URL("weather.json", dir)) ? JSON.parse(readFileSync(new URL("weather.json", dir), "utf8")) : null;
const { stops } = sf;
const year = sf.meta.year;
const run = rf.optimized;
const legs = timeline(run, stops, rf.speed).filter((l) => l.stop >= 0);
const total = sf.meta.children;

// ---- どの地点を実況するか ----
const why = new Map<number, string[]>(); // 区間の添字 → 選んだ理由
const add = (k: number, w: string) => why.set(k, [...(why.get(k) ?? []), w]);
add(0, "最初の地点");
add(legs.length - 1, "最後の地点");
const seenTz = new Set<number>();
legs.forEach((l, k) => {
  const off = stops[l.stop].utcOffset;
  if (!seenTz.has(off)) {
    seenTz.add(off);
    add(k, `このタイムゾーン（UTC${off >= 0 ? "+" : ""}${off}）で最初の地点`);
  }
});
[...legs.keys()].sort((a, b) => stops[legs[b].stop].children - stops[legs[a].stop].children).slice(0, 20).forEach((k) => add(k, "子どもの多い地点"));
const jp = legs.map((l, k) => ({ k, s: stops[l.stop] })).filter((x) => x.s.iso3 === "JPN").sort((a, b) => b.s.children - a.s.children)[0];
if (jp) add(jp.k, "日本でいちばん子どもの多い地点");
if (wf) {
  const snowy = legs.map((l, k) => ({ k, h: hourIndex(l.deliver), w: wf.stops[l.stop] })).filter((x) => isSnow(x.w.code[x.h], x.w.snow[x.h]));
  // 雪の地点は、ルートの中で散らばるように 8 つまで
  for (let j = 0; j < Math.min(8, snowy.length); j++) add(snowy[Math.floor((j * snowy.length) / Math.min(8, snowy.length))].k, "雪の地点");
}
let cum = 0;
const marks = [0.1, 0.25, 0.5, 0.75, 0.9];
legs.forEach((l, k) => {
  const before = cum / total;
  cum += stops[l.stop].children;
  for (const m of marks) if (before < m && cum / total >= m) add(k, `配った子どもが全体の${m * 100}%を超えた`);
});

// ---- 地点ごとの事実（コードで作る。AI はこれだけを使う） ----
let cumC = 0,
  cumKm = 0;
const facts = new Map<number, string>();
const whenOf = new Map<number, string>();
legs.forEach((l, k) => {
  cumC += stops[l.stop].children;
  cumKm += l.km;
  if (!why.has(k)) return;
  const s = stops[l.stop];
  const c = localClock(s, l.deliver, year);
  const h = hourIndex(l.deliver);
  const w = wf?.stops[l.stop];
  const wx = w ? weatherJa(w.code[h]) : null;
  const lines = [
    `地名：${placeName(s)}${s.name && s.name !== s.country ? `（${s.country}）` : ""}`,
    `現地の時刻：12月${c.day} ${c.time}`,
    `この地点の子ども：${people(s.children)}`,
    // 割合は切り捨て（最後の 2 地点の前に「100.0%」と言わないように）
    `ここまでに配った子ども：${people(cumC)}（全体の${(Math.floor((cumC / total) * 1000) / 10).toFixed(1)}%）`,
    `ここまでに寄った地点：${k + 1}か所（全部で${legs.length}か所）`,
    `北極を出てから飛んだ距離：${Math.round(cumKm / 1e4)}万km`,
    ...(wx ? [`天気の予報：${wx.ja}${w!.temp[h] != null ? `、気温${w!.temp[h]}度` : ""}${(w!.snow[h] ?? 0) > 0 ? `、1時間に${w!.snow[h]}cmの雪` : ""}`] : []),
    ...(l.t1 < l.deliver - 1 ? [`早く着いたので、現地の22時になるまで待った`] : []),
    `選んだ理由：${why.get(k)!.join("・")}`,
  ];
  facts.set(k, lines.join("\n"));
  whenOf.set(k, `現地 ${c.day} ${c.time}・${placeName(s)}`);
});

const SYSTEM = `あなたは、クリスマスイブの夜に世界中の子どもへプレゼントを配るサンタクロースのソリを、テレビで実況するアナウンサーです。
地点ごとに渡す「事実」だけを使って、その地点に着いたときの実況を 1〜2 文で書きます。

決まり：
- 1 地点の実況は 60 字以内。読み上げるので記号や括弧は使わず、話し言葉で。楽しく、あたたかく
- 数字（時刻・人数・距離・気温・割合など）は、事実に書いてある値と書き方をそのまま使う。計算して新しい数字を作らない
- 地名・国名は事実に書いてあるものだけ
- 天気は「天気の予報」に書いてあることだけ。予報がなければ天気には触れない
- 子どもたちの様子（寝ている・喜んでいる など）や、その土地の名物・行事など、事実にないことは書かない
- 同じ言い回しをくり返さない。「選んだ理由」は、何を言うかを選ぶ手がかりにする`;

const Out = z.object({ lines: z.array(z.object({ k: z.number().int(), text: z.string() })) });

const keys = [...facts.keys()].sort((a, b) => a - b);
const names = [...new Set(stops.flatMap((s) => [s.name ?? "", s.country]).filter(Boolean))];
const lines: CommentLine[] = [];
const dropped: CommentaryFile["dropped"] = [];
const BATCH = 20;
for (let b = 0; b < keys.length; b += BATCH) {
  const ks = keys.slice(b, b + BATCH);
  const prompt = ks.map((k) => `k=${k}\n${facts.get(k)}`).join("\n\n");
  const out = await generateObject({ system: SYSTEM, prompt, schema: Out, label: "santa-route-optimizer/commentary", maxTokens: 6000 });
  for (const o of out.lines) {
    if (!facts.has(o.k) || !ks.includes(o.k)) continue;
    const c = checkComment(o.text, facts.get(o.k)!, names, (t, a) => checkNumbers(t, a, { relTol: 0 }));
    const l = legs[o.k];
    if (!c.ok) {
      dropped.push({ stop: l.stop, text: o.text, reason: [c.numbers.length ? `数字 ${c.numbers.join("・")}` : "", c.names.length ? `地名 ${c.names.join("・")}` : "", c.weather.length ? `天気 ${c.weather.join("・")}` : ""].filter(Boolean).join("、") });
      continue;
    }
    lines.push({ t: Math.round(l.deliver * 10) / 10, stop: l.stop, when: whenOf.get(o.k)!, text: o.text, why: why.get(o.k)!, facts: facts.get(o.k)! });
  }
  process.stderr.write(".");
}
lines.sort((a, b) => a.t - b.t);
const out: CommentaryFile = { model: resolveModel(), generatedAt: new Date().toISOString().slice(0, 10), speed: rf.speed, lines, dropped };
writeFileSync(new URL("commentary.json", dir), JSON.stringify(out, null, 1));
console.error(`\n実況 ${lines.length}・外した文 ${dropped.length}（選んだ地点 ${keys.length}）`);
