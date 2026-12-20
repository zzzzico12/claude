// 審判（レースコントロール）の文の訳の形と、訳の照合（scripts/race-control.mts が作り、画面と評価が読む）
import { checkNumbers } from "@advent/ai";
import { RC_GLOSSARY } from "./glossary.js";
import { jaName } from "./names.js";
import type { Race } from "./race.js";

export interface RcItem {
  /** スタートからの秒 */
  t: number;
  lap: number;
  /** もとの英語の文 */
  text: string;
  /** 日本語訳（照合で合わなかったものは null。画面には英語だけ出す） */
  ja: string | null;
  /** 説明を付ける用語（AI が用語集から選ぶ。説明の文は用語集の、人が確かめた文をそのまま出す） */
  terms?: string[];
  /** セクターの黄旗・解除、青旗など、何度も出る細かい文（画面では最初は隠す） */
  minor: boolean;
}

export interface RcFile {
  race: string;
  model: string;
  generatedAt: string;
  items: RcItem[];
  /** 照合で合わなかった訳（評価用。attempt は何回目の答えか） */
  dropped: { text: string; ja: string; reason: string; attempt: number }[];
}

export const minorRc = (text: string) => /^(CLEAR IN TRACK SECTOR|YELLOW IN TRACK SECTOR|DOUBLE YELLOW IN TRACK SECTOR|WAVED BLUE FLAG|BLUE FLAG)/.test(text);

/** もとの英語の文に出てくる車（「(TSU)」のようなコード、または「CAR 22」「CARS 1 ... AND 4」「ORDER ... : 31, 1」の車番） */
export function carsIn(race: Race, text: string): number[] {
  // 車番は「CAR 22」「CARS 1 ... AND 4」の直後と、コロンのあとの車番の並びだけ（時刻やラップタイムの数字は車番ではない）
  const nums = new Set([...text.matchAll(/\b(?:CARS?|AND)\s+(\d{1,2})\b/g)].map((m) => Number(m[1])));
  // 「ORDER FOR RESTART: 31, 1, 10」「LAPPED CAR MAY NOW OVERTAKE THE SAFETY CAR: 24」のように、コロンのあとに車番が並ぶもの
  const order = text.match(/(?:ORDER|LAPPED CARS?)[^:]*:\s*([\d,\s]+)/);
  if (order) for (const x of order[1].split(/[,\s]+/)) if (x) nums.add(Number(x));
  return race.drivers.filter((d) => text.includes(`(${d.code})`) || nums.has(d.num)).map((d) => d.num);
}

/** 訳を、もとの文と照合する：数字はもとの文にあるものだけ・名前はもとの文に出てくる車の人だけ・用語は用語集にあるものだけ */
export function rcCheck(race: Race, text: string, ja: string, terms: string[] = []): { ok: boolean; reasons: string[] } {
  const reasons: string[] = [];
  // もとの文の数字（「1:28.123」は 1 と 28.123、「14:32:10」は 14・32・10）
  const allowed = [...text.matchAll(/\d+(?:\.\d+)?/g)].map((m) => Number(m[0]));
  // 訳の「1分28秒123」は「1分28.123秒」にそろえる
  const norm = (s: string) => s.replace(/(\d+)秒(\d{3})/g, "$1.$2秒");
  const n1 = checkNumbers(norm(ja), allowed, { relTol: 0 });
  if (!n1.ok) reasons.push(`訳の数字 ${n1.unmatched.map((n) => n.raw).join("・")}`);
  const unknown = terms.filter((k) => !(k in RC_GLOSSARY));
  if (unknown.length) reasons.push(`用語集にない用語 ${unknown.join("・")}`);
  const known = new Set(carsIn(race, text));
  const names = race.drivers
    .filter((d) => !known.has(d.num))
    .map((d) => jaName(d.code, d.name))
    .filter((nm) => ja.includes(nm));
  if (names.length) reasons.push(`もとの文にいない名前 ${names.join("・")}`);
  return { ok: reasons.length === 0, reasons };
}

/** 用語の説明（用語集の文） */
export const termText = (k: string) => RC_GLOSSARY[k] ?? "";
