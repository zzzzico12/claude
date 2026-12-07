// 英語版 Wikipedia の年の記事から、出来事の行を取り出す（pnpm yearpages）→ data/yearlines.json
//
// - 「1832」〜「1836」（世界）、「YEAR in the United Kingdom」（イギリス）、「YEAR in science」（科学、分野ごと）
// - 箇条書きの行（「* [[January 3]] – …」）を、月日・本文（記法を外した英文）・リンク先に分ける。「** 」の行は親の日付を引き継ぐ
// 記事は CC BY-SA 4.0。画面では日本語の説明に、記事の英文をそのまま引用として添える
import { writeFileSync } from "node:fs";

const UA = "advent-2026/darwin-voyage-map (https://github.com/zzzzico12/claude)";
const dir = new URL("../", import.meta.url);
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

export interface Line {
  page: string;
  kind: "world" | "home" | "science";
  field: string;
  year: number;
  month: number;
  day: number;
  text: string;
  links: string[];
}

/** wikitext の 1 行から、記法を外した英文とリンク先 */
export function plain(w: string): { text: string; links: string[] } {
  const links: string[] = [];
  let t = w
    .replace(/<ref[^>]*\/>/g, "")
    .replace(/<ref[^>]*>[\s\S]*?<\/ref>/g, "")
    .replace(/<!--[\s\S]*?-->/g, "");
  // テンプレートは中身ごと外す（入れ子も）
  for (let k = 0; k < 5; k++) t = t.replace(/\{\{[^{}]*\}\}/g, "");
  t = t
    .replace(/\[\[(?:File|Image):[^\]]*\]\]/gi, "")
    .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, (_, a, b) => (links.push(a), b))
    .replace(/\[\[([^\]]+)\]\]/g, (_, a) => (links.push(a), a))
    .replace(/\[https?:\S+ ([^\]]+)\]/g, "$1")
    .replace(/'{2,}/g, "")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return { text: t, links };
}

/** 行の頭の日付（「January 3 – 」「March – 」）を取り出す */
export function leadDate(text: string): { month: number; day: number; rest: string } | null {
  // イギリス式：「8 June – …」「8–10 June – …」
  const b = text.match(/^(\d{1,2})(?:\s*[–-]\s*\d{1,2})? (January|February|March|April|May|June|July|August|September|October|November|December)\s*[–—-]\s*(.*)$/);
  if (b) return { month: MONTHS.indexOf(b[2]) + 1, day: Number(b[1]), rest: b[3] };
  const m = text.match(/^(January|February|March|April|May|June|July|August|September|October|November|December)(?: (\d{1,2}))?(?:\s*[–-]\s*(?:(?:January|February|March|April|May|June|July|August|September|October|November|December) )?\d{0,2})?\s*[–—-]\s*(.*)$/);
  if (!m) return null;
  return { month: MONTHS.indexOf(m[1]) + 1, day: m[2] ? Number(m[2]) : 0, rest: m[3] };
}

export function parsePage(wikitext: string, page: string, kind: Line["kind"], year: number): Line[] {
  const out: Line[] = [];
  let section = "",
    field = "";
  let parent: { month: number; day: number } | null = null;
  for (const raw of wikitext.split("\n")) {
    const h = raw.match(/^(=+)\s*([^=]+?)\s*=+\s*$/);
    if (h) {
      if (h[1].length === 2) section = h[2];
      field = h[2];
      parent = null;
      continue;
    }
    // 出来事の節（世界・イギリス：Events／Incumbents など、科学：分野の節）
    const useful = kind === "science" ? !/^(Births|Deaths|References|See also|External links|Awards)$/i.test(section) : /^(Events|Undated|Ongoing)$/i.test(section) || /^(Events)$/i.test(section);
    if (!useful || !raw.startsWith("*")) continue;
    const depth = raw.match(/^\*+/)![0].length;
    const { text, links } = plain(raw.replace(/^\*+\s*/, ""));
    if (!text) continue;
    const d = leadDate(text);
    if (depth === 1) parent = d ? { month: d.month, day: d.day } : null;
    // 日付だけの親の行（「* [[May 6]]」）は、下の「**」行に日付を渡すだけ
    if (d && !d.rest) continue;
    const date = d ?? (depth > 1 ? parent : null);
    const body = d ? d.rest : text;
    if (body.length < 20) continue;
    out.push({ page, kind, field: kind === "science" ? field : "", year, month: date?.month ?? 0, day: date?.day ?? 0, text: body, links });
  }
  return out;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const lines: Line[] = [];
  for (let y = 1831; y <= 1836; y++)
    for (const [page, kind] of [
      [`${y}`, "world"],
      [`${y} in the United Kingdom`, "home"],
      [`${y} in science`, "science"],
    ] as const) {
      const r = await fetch(`https://en.wikipedia.org/w/api.php?${new URLSearchParams({ action: "parse", format: "json", formatversion: "2", prop: "wikitext", redirects: "1", page })}`, { headers: { "User-Agent": UA } });
      const d = await r.json();
      if (!d.parse) {
        console.error(`  ${page}：なし`);
        continue;
      }
      const ls = parsePage(d.parse.wikitext, page, kind, y);
      lines.push(...ls);
      console.error(`  ${page}：${ls.length} 行（日付あり ${ls.filter((l) => l.month).length}）`);
      await new Promise((res) => setTimeout(res, 400));
    }
  writeFileSync(new URL("data/yearlines.json", dir), JSON.stringify(lines, null, 1));
  console.error(`合わせて ${lines.length} 行`);
}
