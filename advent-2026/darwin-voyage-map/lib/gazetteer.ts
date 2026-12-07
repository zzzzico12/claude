// 本文から作った地名の一覧（本文の書き方・今の名前 → 位置）で、標本の採集地の文字（「Port Desire, Patagonia; S. Amer:」）を引く
export interface GazEntry {
  key: string;
  lat: number;
  lon: number;
  modern: string;
}

const norm = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z]+/g, " ")
    .trim();

export function makeGazetteer(entries: { names: string[]; lat: number; lon: number; modern: string }[]): GazEntry[] {
  const out: GazEntry[] = [];
  const seen = new Set<string>();
  for (const e of entries)
    for (const n of e.names) {
      const k = norm(n);
      // 短すぎる・ありふれた言葉は引かない（「Rio」「Bay」）
      if (k.length < 5 || seen.has(k)) continue;
      seen.add(k);
      out.push({ key: k, lat: e.lat, lon: e.lon, modern: e.modern });
    }
  // 長い名前から先に当てる（「Bahia Blanca」を「Bahia」より先に）
  return out.sort((a, b) => b.key.length - a.key.length);
}

/** 採集地の文字に、一覧の名前が言葉の切れ目で含まれていれば、その位置（いちばん長い名前） */
export function lookup(gaz: GazEntry[], locality: string): GazEntry | null {
  const t = ` ${norm(locality)} `;
  return gaz.find((g) => t.includes(` ${g.key} `)) ?? null;
}
