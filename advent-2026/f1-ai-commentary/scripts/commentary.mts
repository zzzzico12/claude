// 実況の生成：コードで見つけた出来事（lib/events.ts）を 5 周ごとに区切って Claude に渡し、日本語の実況を書かせる
// 数字と名前は出来事と照合し（lib/commentary.ts の checkLine）、合わない文は出さない。
// 大事な出来事（priority 3）が実況から漏れたら、コードの説明文をそのまま入れる
//
// 使い方：pnpm commentary [--style=beginner|kids] [レースのキー ...]   → public/data/<レース>-commentary[-<style>].json
import { readFileSync, writeFileSync } from "node:fs";
import { z } from "zod";
import { generateObject, resolveModel } from "@advent/ai";
import { checkLine, type Commentary, type Line } from "../lib/commentary.js";
import { detectEvents, type RaceEvent } from "../lib/events.js";
import { glossaryText } from "../lib/glossary.js";
import { jaName } from "../lib/names.js";
import { fmtClock, indexRace, type Race } from "../lib/race.js";

const dir = new URL("../public/data/", import.meta.url);
const index: { id: string }[] = JSON.parse(readFileSync(new URL("index.json", dir), "utf8"));
const WINDOW = 5; // 何周ごとに区切るか

const SYSTEM = `あなたは F1 の日本語のテレビ中継の台本を書きます。話し手は「実況」と「解説」の 2 人です。渡された「出来事」の一覧だけをもとに、その場面で読み上げる掛け合いを書きます。

2 人の役割：
- 実況：場面を伝える。勢いがあり、名前を先に呼ぶ。大事な場面は短い叫びと中身の 2 文に分ける（例：「来た来た来た！」「フェルスタッペン、オコンをかわしてトップ！」）。語尾を散らす（「〜！」「〜だ！」「〜です」「〜か」「〜ぞ」）
- 解説：落ち着いた「です・ます」で、出来事に書いてある数字どうしをつないで意味を補う。例：「前の周はストロールのほうが0.3秒速いので、差は縮まっていますね」「15番手スタートからここまで、見事な追い上げです」「1秒以内が3周、ずっと後ろについています」「路面温度が23度まで下がってきました」
- 実況が解説に振ってもよい（「どう見ますか」「これは大きいですね」）。解説が実況の言葉を受けて返す。同じ人が長く続かないように
- 解説は全体の 3 割くらい。大事さ 3 の瞬間は、まず実況が伝え、解説はそのあとに短く
- 解説者・実況者の名前は出さない

事実の決まり（2 人とも必ず守る）：
- 数字（順位・秒・周・何番手・度）は、出来事に書いてある値だけを使う。計算して新しい数字を作らない。差の秒は小数 1 桁のまま
- ドライバーの名前は、出来事に書いてあるカタカナのとおりに。出来事に出てこないドライバーの名前は出さない
- 理由やこの先の予想は、出来事に書いていなければ書かない。特に解説は、タイヤ・戦略・ミス・燃料・DRS・マシンの調子など、出来事にない理由を言わない。言ってよいのは、出来事にある数字どうしの関係（周回タイムが速い → 差が縮む、など）だけ
- 「並んだ」「インから」「ブレーキを遅らせて」など、データにない走りの様子も書かない。スタート直後の様子は 1 周目のまとめに書いてあることだけ
- 「その直前に〇〇がレースを終えている」は、時刻が近いという事実だけ。「〇〇によるもの」「〇〇のため」のように原因と言い切らない
- 大事さ 3 と 2 の出来事は、必ずどれかの文で伝える。大事さ 1 もできるだけ伝える
- 大事さ 0（場つなぎ）は、出来事のない時間も途切れないようにするための材料。材料ごとに 1〜2 文、全部使う。その材料の時刻に読む文として書く。場つなぎは解説の出番が多くてよい
- 1 つの文で伝えるのは、近い時刻の出来事だけ。各文に、もとにした出来事の id と話し手を付ける

書き方：
- 1 文は 30 字くらいまで、長くても 45 字。読み上げるので記号や括弧は使わない
- 「〇周目から追っていた相手」「スタートは〇番手」「前との差は3周で〇秒から〇秒に」「残り〇周」は、物語として使う
- ファイナルラップとチェッカーはいちばん盛り上げる。順位表と場つなぎは落ち着いて
- 同じ形の文を続けない。前の区間の台本ともかぶらないように
- ラップタイムは「1分28秒032」のように書いてよい`;

// 聞く人に合わせた話し方。事実の決まりは同じで、言い方だけを変える
const STYLES: Record<string, string> = {
  beginner: `

聞く人：F1 をはじめて見る人。
- 専門用語（セーフティカー・赤旗・ピットイン・ファステストラップ・タイムペナルティ・ピットレーンからのスタートなど）は、そのレースで最初に出たときに、解説が短く説明する。説明は下の用語集の言い方を使い、自分の知識で足さない。数字を足さない
- 2 回目からは説明しない。同じ説明をくり返さない
- 「アンダーカット」「デグラデーション」など、用語集にない専門用語は使わない
- 場つなぎでは、今の状況が「つまりどういうことか」を、やさしく言い直してよい（例：「1秒以内ということは、すぐ後ろにぴったりついているということです」）

用語集：
${glossaryText()}`,
  kids: `

聞く人：小学生。
- やさしい言葉で、短く話す。1 文は 25 字くらいまで
- 難しい言葉は使わないか、言いかえる（例：「ピットイン」→「ピットにはいって、タイヤをかえます」、「セーフティカー」→「先導の車が出て、みんなゆっくり走ります」）。言いかえは下の用語集の内容の範囲で
- 数字は大事なものだけにする。差の秒は「1秒もはなれていない」のように言ってよいが、新しい数字は作らない
- 解説は「やさしいお兄さん・お姉さん」のように、です・ますで

用語集：
${glossaryText()}`,
};

// --style=beginner（はじめて見る人向け）・--style=kids（子ども向け）。なければ標準
const styleArg = process.argv.find((a) => a.startsWith("--style="))?.slice(8) ?? "";
if (styleArg && !(styleArg in STYLES)) throw new Error(`--style は ${Object.keys(STYLES).join("・")} のどれか`);
const args = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const ids = args.length ? args : index.map((r) => r.id);
const suffix = styleArg ? `-${styleArg}` : "";

const Out = z.object({
  lines: z.array(z.object({ eventIds: z.array(z.string()), speaker: z.enum(["実況", "解説"]), text: z.string() })),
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
      (prevTexts.length ? `前の区間の最後の台本：\n${prevTexts.map((t) => `- ${t}`).join("\n")}\n` : "") +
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
      out = await generateObject({ system: SYSTEM + (STYLES[styleArg] ?? ""), prompt, schema: Out, label: "f1-ai-commentary/lines", maxTokens: 16000 });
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
      const c = checkLine(race, ix, l.text, evsOf, { plainTerms: !!styleArg });
      if (!c.ok) {
        dropped.push({ eventIds: l.eventIds, text: l.text, reason: [c.numbers.length ? `数字 ${c.numbers.join("・")}` : "", c.names.length ? `名前 ${c.names.join("・")}` : "", c.cause ? "原因の断定" : "", c.positions.length ? `順位 ${c.positions.join("・")}` : "", c.speculation.length ? `データにない話 ${c.speculation.join("・")}` : ""].filter(Boolean).join("、") });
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
        speaker: l.speaker,
      });
    }
    prevTexts = out.lines.slice(-3).map((l) => `${l.speaker}：${l.text}`);
    process.stderr.write(".");
  }

  // 大事な出来事が漏れていたら、コードの説明文で補う
  const covered = new Set(lines.flatMap((l) => l.eventIds));
  for (const e of events)
    if (e.priority === 3 && !covered.has(e.id))
      lines.push({ id: "", t: e.t, lap: e.lap, priority: 3, eventIds: [e.id], drivers: e.drivers, text: e.summary.replace(/[（）]/g, " ") + "！", speaker: "実況", fallback: true });

  // 同じ時刻に重なった文は、読み上げの長さぶん（1 字 0.17 秒）ずらす
  lines.sort((a, b) => a.t - b.t);
  for (let k = 1; k < lines.length; k++) {
    const minT = lines[k - 1].t + Math.min(8, lines[k - 1].text.length * 0.17);
    if (lines[k].t < minT && lines[k].t - lines[k - 1].t < 6) lines[k].t = Math.round(minT * 10) / 10;
  }
  lines.forEach((l, k) => (l.id = `l${k + 1}`));
  const out: Commentary = { race: id, style: styleArg || "standard", model: resolveModel(), generatedAt: new Date().toISOString().slice(0, 10), lines, dropped };
  writeFileSync(new URL(`${id}-commentary${suffix}.json`, dir), JSON.stringify(out, null, 1));
  console.error(`\n${id}${suffix}: 実況 ${lines.length} 文・外した文 ${dropped.length}・出来事 ${events.length}`);
}
