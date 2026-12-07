// 寸法の文章から、絵そのもの（額・台紙を除く）の高さ・幅（cm）を取り出す。AI が数字を「文章のままの文字」で抜き出し、コードで数値にして検算する
//
// 美術館ごとの書き方の例
//   メトロポリタン：Image: 41 5/16 × 18 5/16 in. (105 × 46.5 cm)\nOverall with mounting: 71 1/4 × 23 3/8 in. (181 × 59.4 cm)
//   シカゴ：76.2 × 64.8 cm (30 × 25 1/2 in.)
//   クリーブランド：Overall: 20.3 x 14 cm (8 x 5 1/2 in.)
//   アムステルダム：height 42 cm x width 51 cm
// 検算：① 抜き出した文字が文章の中にそのままあるか ② cm と inch の両方があれば、inch × 2.54 が cm と合うか（1% か 0.6 cm まで）

/** 「41 5/16」「25 1/2」「30」「46.5」「1/2」、inch なら「9 ft. 1 7/8」（フィートとインチ）も数値に（フィートは 12 倍してインチに） */
export function parseNumber(s: string): number | null {
  const ft = s.match(/^\s*(\d+(?:\.\d+)?)\s*(?:ft\.?|feet|')\s*(.*?)\s*(?:in\.?|")?\s*$/i);
  if (ft) {
    const rest = ft[2].trim();
    const inch = rest ? parseNumber(rest) : 0;
    return inch == null ? null : Number(ft[1]) * 12 + inch;
  }
  const t = s
    .trim()
    .replace(/[½]/g, " 1/2")
    .replace(/[¼]/g, " 1/4")
    .replace(/[¾]/g, " 3/4")
    .replace(/,/g, ".")
    .trim();
  const m = t.match(/^(\d+(?:\.\d+)?)?(?:\s*[-–]?\s*(\d+)\s*\/\s*(\d+))?$/);
  if (!m || (!m[1] && !m[2])) return null;
  const whole = m[1] ? Number(m[1]) : 0;
  const frac = m[2] ? Number(m[2]) / Number(m[3]) : 0;
  return whole + frac;
}

export interface Extracted {
  id: string;
  /** 寸法の部分の名前（文章のまま。Image・Overall・sight・drager など。なければ空） */
  part: string;
  /** cm の高さ・幅（文章のままの文字）。なければ null */
  cm: { h: string; w: string } | null;
  /** inch の高さ・幅（文章のままの文字）。なければ null */
  inch: { h: string; w: string } | null;
  /** mm で書かれているとき（文章のままの文字） */
  mm?: { h: string; w: string } | null;
  /** 平らな絵（絵画・素描・版画・写真）の寸法か。彫刻・器・家具などは false */
  flat: boolean;
}

export interface Checked {
  heightCm: number;
  widthCm: number;
  /** 検算が通ったか */
  ok: boolean;
  /** 通らなかった理由 */
  why: string[];
}

const near = (a: number, b: number) => Math.abs(a - b) <= Math.max(0.6, Math.abs(b) * 0.01);
/** 文章の中にその文字があるか（空白のちがいはならす） */
const inText = (s: string, text: string) => text.replace(/\s+/g, " ").includes(s.replace(/\s+/g, " ").trim());

export function check(x: Extracted, text: string): Checked | null {
  const why: string[] = [];
  const pairs: { h: number; w: number; unit: string }[] = [];
  for (const [unit, v, k] of [
    ["cm", x.cm, 1],
    ["mm", x.mm, 0.1],
    ["in", x.inch, 2.54],
  ] as const) {
    if (!v) continue;
    const h = parseNumber(v.h),
      w = parseNumber(v.w);
    if (h == null || w == null) {
      why.push(`${unit} の数字が読めない（${v.h} × ${v.w}）`);
      continue;
    }
    if (!inText(v.h, text) || !inText(v.w, text)) why.push(`${unit} の数字が文章にない（${v.h}・${v.w}）`);
    pairs.push({ h: h * k, w: w * k, unit });
  }
  if (!pairs.length) return null;
  const base = pairs.find((p) => p.unit === "cm") ?? pairs.find((p) => p.unit === "mm") ?? pairs[0];
  for (const p of pairs)
    if (p !== base && (!near(p.h, base.h) || !near(p.w, base.w))) why.push(`${p.unit} と ${base.unit} が合わない（${p.h.toFixed(1)} × ${p.w.toFixed(1)} と ${base.h.toFixed(1)} × ${base.w.toFixed(1)} cm）`);
  if (!x.flat) why.push("平らな絵ではない");
  if (base.h <= 0 || base.w <= 0 || base.h > 2000 || base.w > 2000) why.push("ありえない大きさ");
  return { heightCm: Math.round(base.h * 10) / 10, widthCm: Math.round(base.w * 10) / 10, ok: why.length === 0, why };
}

/** くらべる相手：AI を使わず、文章で最初に出てくる「数 × 数 cm」を取る */
export function regexDims(text: string): { heightCm: number; widthCm: number } | null {
  const num = String.raw`(\d+(?:[.,]\d+)?(?:\s+\d+\/\d+)?)`;
  const m = text.match(new RegExp(`${num}\\s*[x×]\\s*${num}(?:\\s*[x×]\\s*${num})?\\s*cm`, "i"));
  if (m) {
    const h = parseNumber(m[1]),
      w = parseNumber(m[2]);
    if (h != null && w != null) return { heightCm: h, widthCm: w };
  }
  const r = text.match(/height\s+(\d+(?:\.\d+)?)\s*cm\s*[x×]\s*width\s+(\d+(?:\.\d+)?)\s*cm/i);
  if (r) return { heightCm: Number(r[1]), widthCm: Number(r[2]) };
  return null;
}
