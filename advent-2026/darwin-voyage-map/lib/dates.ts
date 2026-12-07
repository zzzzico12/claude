// 本文の日付（「the 16th of January, 1832」「April 8th.」「July 5th, 1832」「August, 1834」）を数値にする
// 年のない日付は、その前に出てきた日付の年を引き継ぐ（月が戻ったら次の年）
export interface Ymd {
  y: number;
  m: number;
  /** 日が書いていなければ 0 */
  d: number;
}

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const M = "(January|February|March|April|May|June|July|August|September|October|November|December)";
const DAY = "(\\d{1,2})(?:st|nd|rd|th)?";
const YEAR = "(18[2-4]\\d)";

/** 文字列の中の日付をすべて（出てくる順に）。年がないものは y: 0 */
export function findDates(text: string): { raw: string; y: number; m: number; d: number; index: number }[] {
  const out: { raw: string; y: number; m: number; d: number; index: number }[] = [];
  const res = [
    // 16th of January, 1832 ／ 16th January 1832
    new RegExp(`\\b${DAY}(?: of)? ${M}(?:,? ${YEAR})?`, "g"),
    // January 16th, 1832 ／ January 16
    new RegExp(`\\b${M},? ${DAY}\\b(?:,? ${YEAR})?`, "g"),
    // August, 1834 ／ August 1834
    new RegExp(`\\b${M},? ${YEAR}\\b`, "g"),
  ];
  const taken: [number, number][] = [];
  for (const [k, re] of res.entries())
    for (const m of text.matchAll(re)) {
      const start = m.index!,
        end = start + m[0].length;
      if (taken.some(([a, b]) => start < b && end > a)) continue;
      let y = 0,
        mo = 0,
        d = 0;
      if (k === 0) {
        d = Number(m[1]);
        mo = MONTHS.indexOf(m[2].toLowerCase()) + 1;
        y = m[3] ? Number(m[3]) : 0;
      } else if (k === 1) {
        mo = MONTHS.indexOf(m[1].toLowerCase()) + 1;
        d = Number(m[2]);
        y = m[3] ? Number(m[3]) : 0;
      } else {
        mo = MONTHS.indexOf(m[1].toLowerCase()) + 1;
        y = Number(m[2]);
      }
      if (d > 31) continue;
      taken.push([start, end]);
      out.push({ raw: m[0], y, m: mo, d, index: start });
    }
  return out.sort((a, b) => a.index - b.index);
}

/** 年のない日付に年を付ける。prev は直前の日付。月が前より戻っていたら次の年 */
export function withYear(dt: { y: number; m: number; d: number }, prev: Ymd | null): Ymd | null {
  if (dt.y) return { y: dt.y, m: dt.m, d: dt.d };
  if (!prev) return null;
  const y = dt.m < prev.m ? prev.y + 1 : prev.y;
  return { y, m: dt.m, d: dt.d };
}

/** 日付を 1 つの数（日の通し番号のようなもの）に。くらべる・並べる用 */
export const dayNumber = (t: Ymd) => t.y * 372 + (t.m - 1) * 31 + Math.max(0, t.d - 1);
export const fmt = (t: Ymd) => `${t.y}-${String(t.m).padStart(2, "0")}${t.d ? `-${String(t.d).padStart(2, "0")}` : ""}`;
