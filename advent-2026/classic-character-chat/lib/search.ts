// 本文の断片を探す（BM25：言葉の一致。ベクトルがあれば合わせる）。サーバー・評価で同じものを使う
//
// BM25：よく出る言葉（the, and など）は軽く、その断片にだけ多く出る言葉を重く数える、検索の定番の点数
// 英語：言葉を小文字にし、所有格（’s）・複数形の s などを落として、同じ言葉として数える（簡単な語幹）
// 日本語：単語の区切りがないので、ひらがな・カタカナ・漢字は「となり合う 2 文字」ずつに分けて数える（2-gram）。
//   ひらがなだけの 2 文字（「した」「てい」など）はどこにでも出るので、ひらがなの並びは除く

export interface Chunk {
  id: string;
  part: number;
  chapter: number;
  title: string;
  n: number;
  text: string;
}

const STOP = new Set(
  "a an the and or but of to in on at by for with from as is was were be been being it its this that these those he she him her his hers i me my we us our you your they them their there here not no so if then than too very can could would should will shall may might must do does did have has had what which who whom whose when where why how all any some such into out up down over under again once about after before above below off just only own same other more most also".split(
    " ",
  ),
);

export type Lang = "en" | "ja";

const CJK = /[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff々ー]/;
const HIRA = /^[\u3040-\u309f]+$/;

/** 日本語：となり合う 2 文字ずつ（漢字・カタカナを含むものだけ）。英数字の言葉はそのまま */
function tokensJa(s: string): string[] {
  const out: string[] = [];
  for (const run of s.match(/[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff々ー]+|[A-Za-z0-9]+/g) ?? []) {
    if (!CJK.test(run[0])) {
      out.push(run.toLowerCase());
      continue;
    }
    if (run.length === 1) {
      if (!HIRA.test(run)) out.push(run);
      continue;
    }
    for (let i = 0; i + 1 < run.length; i++) {
      const g = run.slice(i, i + 2);
      if (!HIRA.test(g)) out.push(g);
    }
  }
  return out;
}

/** 言葉に分ける（英語：小文字・記号を除く・簡単な語幹。日本語：2 文字ずつ） */
export function tokens(s: string, lang: Lang = "en"): string[] {
  if (lang === "ja") return tokensJa(s);
  return s
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/'s\b/g, "")
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length > 1 && !STOP.has(w))
    .map(stem);
}

function stem(w: string): string {
  if (w.length > 4 && w.endsWith("ies")) return w.slice(0, -3) + "y";
  if (w.length > 4 && w.endsWith("es") && /(ss|sh|ch|x)es$/.test(w)) return w.slice(0, -2);
  if (w.length > 3 && w.endsWith("s") && !w.endsWith("ss") && !w.endsWith("us")) return w.slice(0, -1);
  if (w.length > 5 && w.endsWith("ing")) return w.slice(0, -3);
  if (w.length > 4 && w.endsWith("ed")) return w.slice(0, -2);
  return w;
}

export class Bm25 {
  private tf: Map<string, number>[];
  private df = new Map<string, number>();
  private len: number[];
  private avg: number;
  constructor(
    public chunks: Chunk[],
    private lang: Lang = "en",
    private k1 = 1.4,
    private b = 0.75,
  ) {
    this.tf = chunks.map((c) => {
      const m = new Map<string, number>();
      for (const t of tokens(`${c.title} ${c.text}`, lang)) m.set(t, (m.get(t) ?? 0) + 1);
      for (const t of m.keys()) this.df.set(t, (this.df.get(t) ?? 0) + 1);
      return m;
    });
    this.len = this.tf.map((m) => [...m.values()].reduce((a, b) => a + b, 0));
    this.avg = this.len.reduce((a, b) => a + b, 0) / this.len.length;
  }

  /** 点数の高い順に [断片の番号, 点数] */
  search(q: string, k = 8): [number, number][] {
    const N = this.chunks.length;
    const qs = [...new Set(tokens(q, this.lang))];
    const out: [number, number][] = [];
    this.tf.forEach((m, i) => {
      let s = 0;
      for (const t of qs) {
        const f = m.get(t);
        if (!f) continue;
        const df = this.df.get(t)!;
        const idf = Math.log(1 + (N - df + 0.5) / (df + 0.5));
        s += (idf * f * (this.k1 + 1)) / (f + this.k1 * (1 - this.b + (this.b * this.len[i]) / this.avg));
      }
      if (s > 0) out.push([i, s]);
    });
    return out.sort((a, b) => b[1] - a[1]).slice(0, k);
  }
}

/** いくつかの順位の並びを 1 つにまとめる（Reciprocal Rank Fusion：上位に何度も出る断片を上に） */
export function fuse(lists: number[][], k = 60): number[] {
  const s = new Map<number, number>();
  for (const l of lists) l.forEach((id, r) => s.set(id, (s.get(id) ?? 0) + 1 / (k + r + 1)));
  return [...s.entries()].sort((a, b) => b[1] - a[1]).map(([id]) => id);
}

/** 引用の照合用：空白・引用符・ダッシュのちがいをならす（日本語のかぎかっこ・句読点のちがいもならす） */
export const norm = (s: string) =>
  s
    .replace(/[「」『』（）]/g, "")
    .replace(/[、，]/g, "、")
    .replace(/[’‘]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[—–]/g, "-")
    .replace(/_/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();

/** 引用 quote が断片 text の中にそのままあるか（「…」で省略した引用は、省略の前後がそれぞれあるか） */
export function quoteFound(quote: string, text: string): boolean {
  const t = norm(text);
  const ja = /[\u3040-\u9fff]/.test(quote);
  const parts = norm(quote)
    .split(/\s*(?:\.\.\.|…+|‥+)\s*/)
    .map((p) => p.replace(/^["'。、]+|["'。、]+$/g, "").trim())
    .map((p) => (ja ? p.replace(/\s+/g, "") : p))
    .filter((p) => p.length >= (ja ? 5 : 8));
  if (ja) {
    const tj = t.replace(/\s+/g, "");
    return parts.length > 0 && parts.every((p) => tj.includes(p));
  }
  return parts.length > 0 && parts.every((p) => t.includes(p));
}
