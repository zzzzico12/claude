// ベクトル検索（画面とサーバーで同じものを使う）
// 3,000点ほどなので、選んだ絵のベクトルと全部の絵のベクトルの内積を計算して並べるだけ（総当たり）。1回 2ms ほど
// ベクトルは長さ1にしてから 127 倍して int8 にしたもの（scripts/embed.py）。内積 ÷ 127² が、コサイン類似度（-1〜1）の近い値になる

export type ModelName = "clip" | "dino";

export interface Work {
  id: string;
  museum: string;
  title: string;
  artist: string | null;
  date: string | null;
  /** 長い辺 400px の画像（美術館の配信） */
  image: string;
  url: string | null;
  wikidata: string;
  /** 作家（Wikidata の Q 番号） */
  creators: string[];
  /** 芸術運動（作品と作家の P135。Wikidata の Q 番号） */
  movements: string[];
}

export interface Catalog {
  dims: Record<ModelName, number>;
  museums: Record<string, { name: string; ja: string }>;
  works: Work[];
  creators: Record<string, { en: string | null; ja: string | null }>;
  movements: Record<string, { en?: string; ja?: string }>;
  collectedAt: string;
}

export interface Hit {
  index: number;
  /** コサイン類似度（-1〜1） */
  score: number;
}

/** i 番目の絵とのコサイン類似度 */
export function similarity(vecs: Int8Array, dim: number, i: number, j: number): number {
  let s = 0;
  const a = i * dim,
    b = j * dim;
  for (let k = 0; k < dim; k++) s += vecs[a + k] * vecs[b + k];
  return s / (127 * 127);
}

/** i 番目の絵に似ている順に k 件（自分は除く。skip で除くものを決められる） */
export function topK(vecs: Int8Array, dim: number, i: number, k: number, skip?: (j: number) => boolean): Hit[] {
  const n = vecs.length / dim;
  const hits: Hit[] = [];
  for (let j = 0; j < n; j++) {
    if (j === i || skip?.(j)) continue;
    const score = similarity(vecs, dim, i, j);
    // 上位 k 件だけを持つ（少ないので、入れてから並べ直す）
    if (hits.length < k || score > hits[hits.length - 1].score) {
      hits.push({ index: j, score });
      hits.sort((x, y) => y.score - x.score);
      if (hits.length > k) hits.pop();
    }
  }
  return hits;
}

/** 一覧にない絵（アップロードした絵）のベクトル q と、j 番目の絵とのコサイン類似度。q も int8（長さ1を 127 倍） */
export function similarityTo(vecs: Int8Array, dim: number, q: ArrayLike<number>, j: number): number {
  let s = 0;
  const b = j * dim;
  for (let k = 0; k < dim; k++) s += q[k] * vecs[b + k];
  return s / (127 * 127);
}

/** 一覧にない絵のベクトル q に似ている順に k 件 */
export function topKTo(vecs: Int8Array, dim: number, q: ArrayLike<number>, k: number, skip?: (j: number) => boolean): Hit[] {
  const n = vecs.length / dim;
  const hits: Hit[] = [];
  for (let j = 0; j < n; j++) {
    if (skip?.(j)) continue;
    const score = similarityTo(vecs, dim, q, j);
    if (hits.length < k || score > hits[hits.length - 1].score) {
      hits.push({ index: j, score });
      hits.sort((x, y) => y.score - x.score);
      if (hits.length > k) hits.pop();
    }
  }
  return hits;
}

/** 長さ1にして 127 倍し、int8 にする（scripts/embed.py と同じ） */
export function toInt8(v: ArrayLike<number>): Int8Array {
  let n = 0;
  for (let k = 0; k < v.length; k++) n += v[k] * v[k];
  n = Math.sqrt(n) || 1;
  const out = new Int8Array(v.length);
  for (let k = 0; k < v.length; k++) out[k] = Math.max(-127, Math.min(127, Math.round((v[k] / n) * 127)));
  return out;
}
