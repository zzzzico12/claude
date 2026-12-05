// 2枚の絵の、どこが似ているかの説明（AI）。2枚の画像と、美術館・Wikidata のデータ、コードが計算した似ている度合いを Claude に見せる
// 似ている度合い（コサイン類似度）と順位はコードが計算したもの。AI には、画像から見て分かること（構図・色・主題・筆づかい）を説明させる
// 作家や時代のことは facts にあることだけを使わせる。数字は照合する
import { checkNumbers, extractNumbers, generateText } from "@advent/ai";
import { readFileSync } from "node:fs";
import { HttpError } from "./http.js";
import { similarity, similarityTo, topK, topKTo, type Catalog, type ModelName } from "./search.js";

// 作品の一覧とベクトル（public/data。Vercel では vercel.json の includeFiles で関数に入れる）
let cache: { cat: Catalog; vecs: Record<ModelName, Int8Array>; byId: Map<string, number> } | null = null;
export function load() {
  if (cache) return cache;
  const dir = new URL("../public/data/", import.meta.url);
  const cat = JSON.parse(readFileSync(new URL("works.json", dir), "utf8")) as Catalog;
  const bin = (m: ModelName) => {
    const b = readFileSync(new URL(`${m}.bin`, dir));
    return new Int8Array(b.buffer, b.byteOffset, b.byteLength);
  };
  cache = { cat, vecs: { clip: bin("clip"), dino: bin("dino") }, byId: new Map(cat.works.map((w, i) => [w.id, i])) };
  return cache;
}

export const MODEL_DESC: Record<ModelName, string> = {
  clip: "CLIP（何が描いてあるか、主題・雰囲気が近いものを見つけやすいモデル）",
  dino: "DINOv2（形・構図・質感が近いものを見つけやすいモデル）",
};

const SYSTEM = `あなたは美術館の案内役です。画像の AI が「似ている」と判断した2枚の絵（1枚目：選んだ絵、2枚目：似ていると出た絵）を見比べて、どこが似ているかを説明します。
- 画像から見て分かること（構図・形の配置、色づかい、光、主題、筆づかい・質感）で、似ているところを具体的に2〜3点あげる。違うところも1点だけ短く添える
- 作家・時代・美術館のことは facts にあることだけを使う。facts にないこと（作家の生涯、美術史の解説など）は書かない
- similarity（似ている度合い、コサイン類似度）と rank（何番目に似ていたか）はコードが計算した数字。使うときはそのまま使う。新しい数字を作らない
- model は、どんな観点で似ているものを見つけやすいモデルか。説明の最初に、そのモデルらしい似方かどうかを一言で
- first.uploaded が true のときは、1枚目は利用者がアップロードした絵（自分で描いた絵や、撮った写真）。題名・作者は分からないので決めつけない。上手・下手の評価や点数づけはせず、名画とどこが通じているかを楽しく伝える。写っている人がだれかを推測したり、容姿を評価したりしない
- 4〜5文。やさしい日本語で。見出し・箇条書きは使わない`;

async function imageBase64(url: string): Promise<string> {
  // シカゴ美術館の IIIF は AIC-User-Agent がないと 403
  const ua = "advent-calendar-demo/similar-artwork-search (non-commercial; https://github.com/zzzzico12/claude)";
  const res = await fetch(url, { headers: { "User-Agent": ua, "AIC-User-Agent": ua }, signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new HttpError(502, `絵の画像を読めませんでした（HTTP ${res.status}）`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > 3_000_000) throw new HttpError(502, "絵の画像が大きすぎます");
  return buf.toString("base64");
}

export interface Explained {
  text: string;
  unmatched: string[];
  similarity: number;
  rank: number;
}

export async function explain(aId: string, bId: string, model: ModelName): Promise<Explained> {
  const { cat, vecs, byId } = load();
  const i = byId.get(aId),
    j = byId.get(bId);
  if (i == null || j == null) throw new HttpError(400, "作品がありません");
  const dim = cat.dims[model];
  const sim = similarity(vecs[model], dim, i, j);
  const hits = topK(vecs[model], dim, i, 50);
  const rank = hits.findIndex((h) => h.index === j) + 1;
  const facts = {
    model: MODEL_DESC[model],
    similarity: Math.round(sim * 100) / 100,
    rank: rank || null,
    first: describe(cat, i),
    second: describe(cat, j),
    sameArtist: cat.works[i].creators.some((c) => cat.works[j].creators.includes(c)),
  };
  const [a, b] = await Promise.all([imageBase64(cat.works[i].image), imageBase64(cat.works[j].image)]);
  return ask(facts, a, b, "1枚目（選んだ絵）");
}

/** アップロードした絵（ブラウザで軽いモデルが作った int8 ベクトル q と、縮めた JPEG）と、一覧の j 番目の絵 */
export async function explainUpload(image: string, q: Int8Array, bId: string, model: ModelName): Promise<Explained> {
  const { cat, vecs, byId } = load();
  const j = byId.get(bId);
  if (j == null) throw new HttpError(400, "作品がありません");
  const dim = cat.dims[model];
  if (q.length !== dim) throw new HttpError(400, "ベクトルの長さが合いません");
  // 似ている度合いと順位は、ここ（サーバー）で一覧のベクトルから計算し直す
  const sim = similarityTo(vecs[model], dim, q, j);
  const rank = topKTo(vecs[model], dim, q, 50).findIndex((h) => h.index === j) + 1;
  const facts = {
    model: MODEL_DESC[model],
    similarity: Math.round(sim * 100) / 100,
    rank: rank || null,
    first: { uploaded: true },
    second: describe(cat, j),
  };
  return ask(facts, image, await imageBase64(cat.works[j].image), "1枚目（利用者がアップロードした絵）");
}

function describe(cat: Catalog, k: number) {
  const w = cat.works[k];
  return {
    title: w.title,
    artist: w.artist,
    artistJa: w.creators.map((c) => cat.creators[c]?.ja).find(Boolean) ?? null,
    date: w.date,
    museum: cat.museums[w.museum]?.ja,
    movements: w.movements.map((m) => cat.movements[m]?.ja ?? cat.movements[m]?.en).filter(Boolean),
  };
}

async function ask(facts: { similarity: number; rank: number | null }, a: string, b: string, firstLabel: string): Promise<Explained> {
  const text = await generateText({
    label: "similar-artwork-search/explain",
    system: SYSTEM,
    prompt: [
      { type: "text", text: firstLabel },
      { type: "image", source: { type: "base64", media_type: "image/jpeg", data: a } },
      { type: "text", text: "2枚目（似ていると出た絵）" },
      { type: "image", source: { type: "base64", media_type: "image/jpeg", data: b } },
      { type: "text", text: `facts:\n${JSON.stringify(facts, null, 1)}` },
    ],
    maxTokens: 800,
  });
  // 年も facts と照合する。10 以下の整数（「2枚」「3点」など）は数えない
  const allowed = extractNumbers(JSON.stringify(facts)).map((n) => n.value);
  const unmatched = checkNumbers(text, allowed, { relTol: 0.01, ignore: (n) => Number.isInteger(n.value) && Math.abs(n.value) <= 10 }).unmatched.map((n) => n.raw);
  return { text, unmatched, similarity: facts.similarity, rank: facts.rank ?? 0 };
}
