// 分類の結果（種ごとの確からしさ）と GBIF の観察記録から、答えの候補を作る（画面と評価の両方で使う）
// - 確からしさが MIN_SCORE 以上の種を、高い順に
// - 鳥で、その場所・季節に GBIF の記録がある種 → 残す（kept）
// - 鳥で、記録がない種 → 外す（no-record）
// - 鳥だが GBIF の種の番号がわからない → 残すが、照合できないと書く（no-key）
// - 鳥以外（カエル・虫・けものなど。BirdNET+ は鳥以外の声も分類する） → 外す（not-bird）
import type { Occurrence } from "./gbif.js";

export const MIN_SCORE = 0.1;

export type Status = "kept" | "no-record" | "no-key" | "not-bird";

export interface Candidate {
  ix: number;
  sci: string;
  en: string;
  ja: string;
  group: string;
  score: number;
  gbifKey: number | null;
  /** その場所・季節の GBIF の記録の数 */
  records: number | null;
  status: Status;
  /** 確からしさが 0.25 以上だった区切りの始まり（秒） */
  heardAt: number[];
}

export function candidates(
  scores: ArrayLike<number>,
  labels: [string, string, string, string][],
  gbifKeys: Record<string, number>,
  occ: Occurrence | null,
  heard?: Map<number, number[]>,
  limit = 20,
  /** 2つ目の結びつけ（属の付け替え・種を分けるかどうかの違い）：BirdNET の学名 → 追加の GBIF の種の番号 */
  extra: Record<string, number[]> = {},
): Candidate[] {
  const idx: number[] = [];
  for (let i = 0; i < scores.length; i++) if (scores[i] >= MIN_SCORE) idx.push(i);
  idx.sort((a, b) => scores[b] - scores[a]);
  return idx.slice(0, limit).map((i) => {
    const [sci, en, ja, group] = labels[i];
    const key = gbifKeys[sci] ?? null;
    // 学名どおりの番号と、追加の番号の記録を足す
    const all = key != null ? [key, ...(extra[sci] ?? [])] : (extra[sci] ?? []);
    const records = all.length && occ ? all.reduce((n, k) => n + (occ.counts.get(k) ?? 0), 0) : null;
    const status: Status = group !== "Aves" ? "not-bird" : !all.length ? "no-key" : !occ ? "kept" : records! > 0 ? "kept" : "no-record";
    return { ix: i, sci, en, ja, group, score: Math.round(scores[i] * 1000) / 1000, gbifKey: key, records, status, heardAt: heard?.get(i) ?? [] };
  });
}

/** 絞り込みのあとで、いちばん確からしい鳥（なければ null） */
export const bestKept = (cs: Candidate[]) => cs.find((c) => c.status === "kept" || c.status === "no-key") ?? null;
