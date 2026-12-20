// 朝刊風の記事：記事に使ってよい事実をコードで集め（raceFacts）、AI が書いた記事をその事実と照合する（checkArticle）
// scripts/article.mts が作り、画面（朝刊）と評価が読む
import { checkNumbers, ignoreYears } from "@advent/ai";
import { positionClaims, SPECULATION } from "./commentary.js";
import type { RaceEvent } from "./events.js";
import { jaName, jaTeam } from "./names.js";
import { orderAt, pitLaneStarters, type Race, type RaceIndex } from "./race.js";

export interface Article {
  race: string;
  model: string;
  generatedAt: string;
  /** 主見出し */
  headline: string;
  /** 袖見出し（主見出しの横の小さい見出し） */
  subhead: string;
  /** リード（記事の頭の要約） */
  lead: string;
  body: string[];
  /** 解説者の戦評 */
  column: { title: string; text: string };
  /** 記事に使ってよい事実（コードで作った。照合のもと） */
  facts: string[];
  /** 何回目の答えで照合を通ったか。通らなければ null（そのときは記事を出さない） */
  passedAt: number | null;
  /** 照合で合わなかったところ（何回目の答えか） */
  issues: { attempt: number; reasons: string[] }[];
}

const r1 = (x: number) => Math.round(x * 10) / 10;
const CIRCUIT_JA: Record<string, string> = {
  Interlagos: "インテルラゴス",
  Montreal: "モントリオール",
  Silverstone: "シルバーストン",
  "Yas Marina Circuit": "ヤス・マリーナ・サーキット",
};

/** 記事に使ってよい事実を、データと出来事から作る。数字と名前はここにあるものだけを使わせる */
export function raceFacts(race: Race, ix: RaceIndex, events: RaceEvent[]): string[] {
  const name = (n: number) => {
    const d = ix.byNum.get(n);
    return d ? jaName(d.code, d.name) : `#${n}`;
  };
  const team = (n: number) => jaTeam(ix.byNum.get(n)?.team ?? "");
  const [y, m, d] = race.date.split("-").map(Number);
  const pitLane = pitLaneStarters(race);
  // グリッドの番号は、出走しなかった車も数えた正式な並び
  const grid = orderAt(ix, -1);
  const slot = (n: number) => grid.indexOf(n) + 1;
  const out: string[] = [];
  out.push(`${race.title}。${y}年${m}月${d}日、${CIRCUIT_JA[race.circuit] ?? race.circuit}。全${race.laps}周`);
  if (race.note) out.push(`レースの紹介：${race.note}`);

  // 結果（完走した人）
  const fin = race.drivers.filter((x) => x.finish != null).sort((a, b) => a.finish! - b.finish!);
  for (const x of fin.slice(0, 10)) {
    const g = typeof x.gapToLeader === "number" ? `、優勝から${r1(x.gapToLeader)}秒差` : typeof x.gapToLeader === "string" && x.gapToLeader ? `、${x.gapToLeader.replace("+", "").replace(" LAP", "周遅れ").replace("S", "")}` : "";
    const s = slot(x.num);
    out.push(`結果${x.finish}位：${team(x.num)}の${jaName(x.code, x.name)}（${pitLane.has(x.num) ? "ピットレーンからスタート" : `グリッド${s}番手`}${g}）`);
  }
  // 大きく上がった人（グリッド → 結果）
  const gains = fin
    .filter((x) => !pitLane.has(x.num) && slot(x.num) > 0)
    .map((x) => ({ x, g: slot(x.num) - x.finish! }))
    .filter((v) => v.g >= 5)
    .sort((a, b) => b.g - a.g)
    .slice(0, 3);
  for (const v of gains) out.push(`大きく順位を上げた：${jaName(v.x.code, v.x.name)}はグリッド${slot(v.x.num)}番手から${v.x.finish}位、${v.g}つ上げた`);
  // レースを終えた人
  for (const x of race.drivers.filter((x) => x.finish == null && x.status !== "出走せず")) {
    const e = events.find((ev) => ev.kind === "retire" && ev.drivers[0] === x.num);
    out.push(`${x.status}：${jaName(x.code, x.name)}${e ? `（${e.lap}周目）` : ""}`);
  }
  const dns = race.drivers.filter((x) => x.status === "出走せず");
  if (dns.length) out.push(`出走しなかった：${dns.map((x) => jaName(x.code, x.name)).join("・")}`);
  if (pitLane.size) out.push(`ピットレーンからスタート：${[...pitLane.keys()].map(name).join("・")}`);

  // 先頭を走った周
  const ledLaps = new Map<number, number>();
  for (let lap = 1; lap <= race.laps; lap++) {
    const t = race.drivers.reduce((a, x) => Math.min(a, ix.lapStart.get(x.num)?.[lap - 1] ?? Infinity), Infinity);
    if (!Number.isFinite(t)) continue;
    const o = orderAt(ix, t + 30);
    if (o[0] != null) ledLaps.set(o[0], (ledLaps.get(o[0]) ?? 0) + 1);
  }
  out.push(`先頭を走った周（各周の始まりから 30 秒後の先頭で数えた）：${[...ledLaps].sort((a, b) => b[1] - a[1]).map(([n, c]) => `${name(n)}${c}周`).join("、")}`);

  // 出来事（大事さ 2 以上）。順位表と場つなぎは入れない
  for (const e of events.filter((e) => e.priority >= 2 && e.kind !== "standings" && e.kind !== "battle"))
    out.push(`${e.lap}周目：${e.summary}`);
  // ファステストラップ（最後に更新したもの）
  const fl = events.filter((e) => e.kind === "fastest").pop();
  if (fl) out.push(`この記録の最後のファステストラップ：${fl.lap}周目、${fl.summary}`);
  const pits = race.pits.filter((p) => p[0] > 0).length;
  out.push(`ピットインは全部で${pits}回（赤旗の中断中に並んだものも含む）`);
  return out;
}

/** 記事の文章を、事実と照合する：数字は事実にあるものだけ・名前は事実に出てくる人だけ・「名前…N位」は最終結果か事実の行と・データにない話の言葉 */
export function checkArticle(race: Race, ix: RaceIndex, facts: string[], text: string): string[] {
  const reasons: string[] = [];
  const factText = facts.join("\n");
  const norm = (s: string) => s.replace(/(\d+)秒(\d{3})/g, "$1.$2秒");
  const allowed = [...norm(factText).matchAll(/\d+(?:\.\d+)?/g)].map((m) => Number(m[0]));
  const n = checkNumbers(norm(text), allowed, { relTol: 0, ignore: ignoreYears });
  if (!n.ok) reasons.push(`事実にない数字：${[...new Set(n.unmatched.map((x) => x.raw))].join("・")}`);
  const names = race.drivers.map((d) => jaName(d.code, d.name)).filter((nm) => text.includes(nm) && !factText.includes(nm));
  if (names.length) reasons.push(`事実に出てこない名前：${names.join("・")}`);
  // 「名前…N位」は最終結果と照合する（チェッカーの前後 1 分のどこかでその順位なら一致）
  const cheq = race.raceControl.find((m) => m[3] === "CHEQUERED")?.[0];
  if (cheq != null) {
    // 最終結果と違っても、事実の 1 行に「その人」と「その順位」が一緒に書いてあれば、途中の順位として認める
    const inFacts = (claim: string) => {
      const [nm, pos] = claim.split(" ");
      const n = pos.replace("位", "");
      return facts.some((f) => f.includes(nm) && new RegExp(`(^|[^\\d.])${n}(位|番手)`).test(f));
    };
    const bad = positionClaims(race, ix, text, cheq, cheq).filter((p) => !p.ok && !inFacts(p.claim));
    if (bad.length) reasons.push(`事実と合わない順位：${bad.map((p) => p.claim).join("・")}（最終結果か、事実に書いてある順位だけを使う）`);
  }
  const spec = [...new Set(text.match(SPECULATION) ?? [])];
  if (spec.length) reasons.push(`データにない話：${spec.join("・")}`);
  if (/による|のため|が原因|せいで|を受けて|で出動/.test(text) && /セーフティカー|赤旗|バーチャル/.test(text)) {
    // SC・赤旗の原因の言い切りだけを見る（「〇〇のため」すべてを禁止はしない）
    for (const s of text.split(/[。！]/))
      if (/セーフティカー|赤旗|バーチャル/.test(s) && /による|のため|が原因|せいで|を受けて|で出動/.test(s)) reasons.push(`原因の言い切り：「${s}」`);
  }
  return reasons;
}
