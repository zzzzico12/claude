// 実況の生成：コードで見つけた出来事（lib/events.ts）を 5 周ごとに区切って Claude に渡し、日本語の実況を書かせる
// 数字と名前は出来事と照合し（lib/commentary.ts の checkLine）、合わない文は出さない。
// 大事な出来事（priority 3）が実況から漏れたら、コードの説明文をそのまま入れる
//
// 使い方：pnpm commentary [レースのキー ...]   → public/data/<レース>-commentary.json
import { readFileSync, writeFileSync } from "node:fs";
import { z } from "zod";
import { generateObject, resolveModel } from "@advent/ai";
import { checkLine, type Commentary, type Line } from "../lib/commentary.js";
import { detectEvents, type RaceEvent } from "../lib/events.js";
import { jaName } from "../lib/names.js";
import { fmtClock, indexRace, type Race } from "../lib/race.js";

const dir = new URL("../public/data/", import.meta.url);
const index: { id: string }[] = JSON.parse(readFileSync(new URL("index.json", dir), "utf8"));
const ids = process.argv.slice(2).length ? process.argv.slice(2) : index.map((r) => r.id);
const WINDOW = 5; // 何周ごとに区切るか

const SYSTEM = `あなたは F1 の日本語のテレビ実況アナウンサーです。渡された「出来事」の一覧だけをもとに、その場面で読み上げる実況を書きます。
声に出したときに、見ている人の気持ちが上がる実況にしてください。

事実の決まり（必ず守る）：
- 数字（順位・秒・周・何番手）は、出来事に書いてある値だけを使う。計算して新しい数字を作らない。差の秒は小数 1 桁のまま
- ドライバーの名前は、出来事に書いてあるカタカナのとおりに。出来事に出てこないドライバーの名前は出さない
- 理由（タイヤ・戦略・ミス・天気の影響など）や、この先の予想は、出来事に書いていなければ書かない。「並んだ」「インから」「ブレーキを遅らせて」など、データにない走りの様子も書かない。スタート直後の様子（誰が先頭で1コーナーへ、など）は 1 周目のまとめに書いてあることだけ
- 「その直前に〇〇がレースを終えている」は、時刻が近いという事実だけ。「〇〇によるもの」「〇〇のため」のように原因と言い切らない
- 大事さ 3 と 2 の出来事は、必ずどれかの文で伝える。大事さ 1 もできるだけ伝える
- 大事さ 0（場つなぎ）は、出来事のない時間も実況が途切れないようにするための材料。材料ごとに 1〜2 文、全部使う。その材料の時刻に読む文として書く
- 1 つの文で伝えるのは、近い時刻の出来事だけ。各文に、もとにした出来事の id を付ける

臨場感の出し方：
- 1 文は 30 字くらいまで、長くても 45 字。読み上げるので記号や括弧は使わない
- 大事な場面は、短い叫びと中身の 2 文に分ける。例：「来た来た来た！」「フェルスタッペン、オコンをかわしてトップ！」
- 名前を先に呼ぶ。「〇〇が〜しました」より「〇〇、抜いた！」「〇〇、4位浮上！」
- 「〇周目から追っていた相手」「スタートは〇番手」「前との差は3周で〇秒から〇秒に」は、物語として使う。例：「ついに仕留めた！」「15番手スタートから、ここまで来た！」「じわじわ詰めてきた！」
- 「残り〇周」があれば終盤の緊張に使う。ファイナルラップとチェッカーはいちばん盛り上げる
- 語尾を散らす（「〜！」「〜だ！」「〜です」「〜か」「〜ぞ」）。同じ言い回しをくり返さない。前の区間の実況ともかぶらないように
- 順位表と場つなぎは落ち着いて。全部が叫びだと疲れるので、静かな場面は静かに。場つなぎでは、チーム名・前の周のタイム・差の変化を使って、解説のように話してよい（例：「6位はマクラーレンのピアストリ。前のローソンとは2.2秒」「先頭ラッセル、前の周は1分24秒238。じわりと差を広げます」）
- 場つなぎで同じ形の文を続けない。「〇位は〜」ばかりにならないように
- ラップタイムは「1分28秒032」のように書いてよい`;

const Out = z.object({
  lines: z.array(z.object({ eventIds: z.array(z.string()), text: z.string() })),
});

const PRIO = ["場つなぎ", "中団", "上位の動き", "必ず伝える"];

for (const id of ids) {
  const race: Race = JSON.parse(readFileSync(new URL(`${id}.json`, dir), "utf8"));
  const ix = indexRace(race);
  const events = detectEvents(race, ix); // 大事さ 0 の出来事は、場つなぎの材料として渡す
  const byId = new Map(events.map((e) => [e.id, e]));
  const lines: Line[] = [];
  const dropped: Commentary["dropped"] = [];
  const name = (n: number) => {
    const d = ix.byNum.get(n);
    return d ? jaName(d.code, d.name) : `#${n}`;
  };

  // 区切り：スタート〜1 周目、以降 5 周ごと
  const windows: RaceEvent[][] = [];
  for (const e of events) {
    const w = e.lap <= 1 ? 0 : Math.ceil((e.lap - 1) / WINDOW);
    (windows[w] ??= []).push(e);
  }
  let prevTexts: string[] = [];
  for (const evs of windows) {
    if (!evs?.length) continue;
    const prompt =
      `レース：${race.title}（全${race.laps}周）\n` +
      (prevTexts.length ? `前の区間の最後の実況：\n${prevTexts.map((t) => `- ${t}`).join("\n")}\n` : "") +
      `\nこの区間の出来事（時刻はスタートからの経過）：\n` +
      evs
        .map(
          (e) =>
            `- id=${e.id}｜${e.lap}周目｜${fmtClock(e.t)}｜大事さ ${e.priority}（${PRIO[e.priority]}）｜${e.summary}` +
            (race.laps - e.lap <= 15 && e.lap < race.laps ? `｜残り${race.laps - e.lap}周` : "") +
            (e.drivers.length ? `｜関わるドライバー：${e.drivers.map(name).join("・")}` : ""),
        )
        .join("\n");
    let out: z.infer<typeof Out>;
    try {
      out = await generateObject({ system: SYSTEM, prompt, schema: Out, label: "f1-ai-commentary/lines", maxTokens: 16000 });
    } catch (err) {
      console.error(`${id}: 生成に失敗 ${err}`);
      continue;
    }
    for (const l of out.lines) {
      const evsOf = l.eventIds.map((x) => byId.get(x)).filter((e): e is RaceEvent => e != null && evs.includes(e));
      if (!evsOf.length) {
        dropped.push({ eventIds: l.eventIds, text: l.text, reason: "出来事の id がこの区間にない" });
        continue;
      }
      const c = checkLine(race, ix, l.text, evsOf);
      if (!c.ok) {
        dropped.push({ eventIds: l.eventIds, text: l.text, reason: [c.numbers.length ? `数字 ${c.numbers.join("・")}` : "", c.names.length ? `名前 ${c.names.join("・")}` : "", c.cause ? "原因の断定" : "", c.positions.length ? `順位 ${c.positions.join("・")}` : ""].filter(Boolean).join("、") });
        continue;
      }
      const first = evsOf.reduce((a, b) => (a.t <= b.t ? a : b));
      lines.push({
        id: "",
        t: first.t,
        lap: first.lap,
        priority: Math.max(...evsOf.map((e) => e.priority)),
        eventIds: evsOf.map((e) => e.id),
        drivers: [...new Set(evsOf.flatMap((e) => e.drivers))],
        text: l.text,
      });
    }
    prevTexts = out.lines.slice(-2).map((l) => l.text);
    process.stderr.write(".");
  }

  // 大事な出来事が漏れていたら、コードの説明文で補う
  const covered = new Set(lines.flatMap((l) => l.eventIds));
  for (const e of events)
    if (e.priority === 3 && !covered.has(e.id))
      lines.push({ id: "", t: e.t, lap: e.lap, priority: 3, eventIds: [e.id], drivers: e.drivers, text: e.summary.replace(/[（）]/g, " ") + "！", fallback: true });

  // 同じ時刻に重なった文は、読み上げの長さぶん（1 字 0.17 秒）ずらす
  lines.sort((a, b) => a.t - b.t);
  for (let k = 1; k < lines.length; k++) {
    const minT = lines[k - 1].t + Math.min(8, lines[k - 1].text.length * 0.17);
    if (lines[k].t < minT && lines[k].t - lines[k - 1].t < 6) lines[k].t = Math.round(minT * 10) / 10;
  }
  lines.forEach((l, k) => (l.id = `l${k + 1}`));
  const out: Commentary = { race: id, model: resolveModel(), generatedAt: new Date().toISOString().slice(0, 10), lines, dropped };
  writeFileSync(new URL(`${id}-commentary.json`, dir), JSON.stringify(out, null, 1));
  console.error(`\n${id}: 実況 ${lines.length} 文・外した文 ${dropped.length}・出来事 ${events.length}`);
}
