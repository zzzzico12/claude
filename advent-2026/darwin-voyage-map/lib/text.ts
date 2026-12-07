// 『ビーグル号航海記』（Project Gutenberg #944）の本文を、章と段落に分ける
export interface Paragraph {
  /** 「3-12」＝第 3 章の 12 段落め */
  id: string;
  chapter: number;
  n: number;
  text: string;
}
export interface Chapter {
  n: number;
  /** 章の題（「ST. JAGO--CAPE DE VERD ISLANDS」） */
  title: string;
  /** 章の初めの見出しの並び（「Porto Praya--Ribeira Grande--…」） */
  synopsis: string;
  paragraphs: Paragraph[];
}

const ROMAN: Record<string, number> = { I: 1, V: 5, X: 10, L: 50 };
export function roman(s: string): number {
  let n = 0;
  for (let i = 0; i < s.length; i++) {
    const v = ROMAN[s[i]],
      next = ROMAN[s[i + 1]] ?? 0;
    n += v < next ? -v : v;
  }
  return n;
}

export function parseBook(raw: string): Chapter[] {
  const body = raw.slice(raw.indexOf("*** START"), raw.indexOf("*** END"));
  const parts = body.split(/^CHAPTER ([IVXL]+)\s*$/m);
  const chapters: Chapter[] = [];
  for (let k = 1; k < parts.length; k += 2) {
    const n = roman(parts[k]);
    const blocks = parts[k + 1]
      .replace(/\r/g, "")
      .split(/\n\s*\n/)
      .map((b) => b.replace(/\s+/g, " ").trim())
      .filter(Boolean);
    const [title = "", synopsis = "", ...rest] = blocks;
    chapters.push({
      n,
      title,
      synopsis,
      paragraphs: rest.map((text, i) => ({ id: `${n}-${i + 1}`, chapter: n, n: i + 1, text })),
    });
  }
  return chapters;
}
