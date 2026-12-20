// 実況の形と、実況の文章の数字・名前の照合（scripts/commentary.mts が作り、画面と評価が読む）
import { checkNumbers } from "@advent/ai";
import { lapFacts, type RaceEvent } from "./events.js";
import { jaName } from "./names.js";
import type { Race, RaceIndex } from "./race.js";

export interface Line {
  id: string;
  /** 読み始める時刻（スタートからの秒）。もとにした出来事の時刻 */
  t: number;
  lap: number;
  priority: number;
  /** もとにした出来事 */
  eventIds: string[];
  /** 話している車（コース図とタイミングで光らせる） */
  drivers: number[];
  text: string;
  /** 話し手：実況（場面を伝える）か解説（数字の意味を補う）。前の版のファイルにはない */
  speaker?: Speaker;
  /** AI の文が照合で外れたか漏れたので、コードの説明文をそのまま使った */
  fallback?: boolean;
}

export type Speaker = "実況" | "解説";

export interface Commentary {
  race: string;
  /** 聞く人に合わせた話し方：standard・beginner（はじめて）・kids（子ども）。前の版のファイルにはない */
  style?: string;
  model: string;
  generatedAt: string;
  lines: Line[];
  /** 照合で外した文（評価用） */
  dropped: { eventIds: string[]; text: string; reason: string }[];
}

export interface CheckResult {
  ok: boolean;
  /** データと合わない数字 */
  numbers: string[];
  /** もとにした出来事に出てこないドライバーの名前 */
  names: string[];
  /** SC などの原因を言い切っている */
  cause: boolean;
  /** その時刻の順位と合わない「名前…N位」 */
  positions: string[];
  /** データにない話（タイヤ・戦略・ミスなど）の言葉 */
  speculation: string[];
}

/** OpenF1 のこのアプリで使うデータからは言えない話。解説は理由を言いたくなるので、この言葉が入った文は出さない */
export const SPECULATION = /タイヤ|ソフト|ミディアム|ハード|インター|ウェット|戦略|作戦|アンダーカット|オーバーカット|ミス|燃料|ダウンフォース|グリップ|デグラ|摩耗|アンダーステア|オーバーステア|DRS|スリップストリーム|トウ|セッティング|エンジン|トラブル|無線|指示|狙い通り|計算通り/g;

/** 実況の 1 文を、もとにした出来事の数字・名前と照合する */
export function checkLine(race: Race, ix: RaceIndex, text: string, evs: RaceEvent[], opt: { plainTerms?: boolean } = {}): CheckResult {
  const allowed = evs.flatMap((e) => [...Object.values(e.facts), ...lapFacts(race, ix, e)]);
  // ラップタイムの「1分28秒032」は「1分28.032秒」にそろえてから照合する
  const norm = text.replace(/(\d+)秒(\d{3})/g, "$1.$2秒");
  // 「1周目」「2番手」の序数・「3周続く」なども facts に入れてある。年号は入れない
  const nums = checkNumbers(norm, allowed, { relTol: 0 });
  // SC・VSC・赤旗の「その直前に〇〇がレースを終えている」は、原因とは言い切らない（止まった場所はデータからわからない）
  const cause = evs.some((e) => e.summary.includes("その直前に")) && /による|のため|が原因|せいで|を受けて|で出動/.test(text);
  const known = new Set(evs.flatMap((e) => e.drivers));
  const names = race.drivers
    .filter((d) => !known.has(d.num))
    .map((d) => jaName(d.code, d.name))
    .filter((n) => text.includes(n));
  // 「名前…N位」を、その時刻の順位とデータで直接照合する（出来事の数字にある値でも、別の人の順位を書いていることがある）
  const t0 = Math.min(...evs.map((e) => e.t)),
    t1 = Math.max(...evs.map((e) => e.t));
  const pos = positionClaims(race, ix, text, t0, t1).filter((p) => !p.ok).map((p) => p.claim);
  // 「はじめて」「こども」では、ピットインの言いかえ（「タイヤ交換」「タイヤをかえる」）だけは用語の説明として認める
  const specText = opt.plainTerms ? text.replace(/タイヤ(の)?(交換|を(替|換|か)え)/g, "") : text;
  const speculation = [...new Set(specText.match(SPECULATION) ?? [])];
  return {
    ok: nums.ok && names.length === 0 && !cause && pos.length === 0 && speculation.length === 0,
    numbers: nums.unmatched.map((n) => n.raw),
    names,
    cause,
    positions: pos,
    speculation,
  };
}

/** 出来事を通さず、データから直接確かめる：文の中の「N位」「N番手」が、その時刻のそのドライバーの順位と合っているか。
 *  どのドライバーの順位かは、次の決まりで読む（読めないものは数えない）
 *  - 「8位ピアストリ」のように、数字のすぐ後ろに名前があれば、その人
 *  - 「A が B を抜いて N位」は A（「は・が・も」のついた名前）。それ以外は、数字の前でいちばん近い名前（間に別の名前がないとき）
 *  - 「N番手から」「N位を走っていた」「N番手スタート」のように過去を指すもの、「2位と1.7秒差」のような相手の順位は数えない
 *  順位の更新は数秒遅れることがあるので、読み始めの 10 秒前〜もとにした最後の出来事の 60 秒後のどこかで、その順位になっていれば一致とする */
export function positionClaims(race: Race, ix: RaceIndex, text: string, t: number, tLast: number) {
  const names = race.drivers.map((d) => ({ d, nm: jaName(d.code, d.name) }));
  const hits = names
    .flatMap(({ d, nm }) => [...text.matchAll(new RegExp(nm, "g"))].map((m) => ({ d, at: m.index!, end: m.index! + nm.length })))
    .sort((x, y) => x.at - y.at);
  const res: { claim: string; ok: boolean }[] = [];
  for (const m of text.matchAll(/(\d+)(位|番手)/g)) {
    const at = m.index!,
      end = at + m[0].length;
    const after = text.slice(end, end + 6);
    if (/^(から|を走って|との|とは|と\d|スタート)/.test(after)) continue; // 過去の順位・「2位との差」「2位とは1.3秒」「2位と1.7秒差」・「15番手スタート」
    // 「8位ピアストリ」「8位のピアストリ」「2位はオコン」「3位にはガスリー」（読点をはさむものは、その人ではない）
    const link = text.slice(end).match(/^(の|は|には|に|が)?/)![0].length;
    let who = hits.find((h) => h.at === end + link) ?? null;
    if (/^\d+(位|番手)/.test(text.slice(end))) continue; // 「4位5位」のように並んだものは読めない
    if (!who) {
      const before = hits.filter((h) => h.end <= at);
      const near = before[before.length - 1];
      if (near && at - near.end <= 16) {
        const between = text.slice(near.end, at);
        // 「A が B（、C）を抜いて N位」「A は B に抜かれて N位」は A：同じ文の中で、「は・が・も」のついたいちばん近い名前
        const clause = Math.max(text.lastIndexOf("。", at), text.lastIndexOf("！", at), text.lastIndexOf("？", at));
        const subj = before.filter((h) => h.at > clause && h !== near && /^[はがも]/.test(text.slice(h.end))).pop();
        if (/抜|かわ/.test(between)) who = subj ?? null; // 抜いた人が書かれていなければ読めない
        else if (!/抜|かわ/.test(text.slice(near.at - 4, near.at))) who = near;
      }
    }
    if (!who) continue;
    const want = Number(m[1]);
    let ok = false;
    for (let tt = t - 10; tt <= tLast + 60; tt += 2) if (ix.pos.valueAt(who.d.num, tt) === want) ok = true;
    res.push({ claim: `${jaName(who.d.code)} ${want}位`, ok });
  }
  return res;
}

