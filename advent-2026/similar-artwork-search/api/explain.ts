// POST /api/explain  2枚の絵のどこが似ているか（AI）
//   一覧の絵どうし：{ "a": "aic-28560", "b": "met-436535", "model": "clip" }
//   アップロードした絵と一覧の絵：{ "upload": { "image": "<JPEG の base64>", "vec": [int8 の配列] }, "b": "met-436535", "model": "clip" }
// 同じ組み合わせ・同じモデルは1週間使い回す（アップロードした絵は、画像のハッシュで）。全体で1日10回・1人3回
// アップロードした絵は Claude に送るだけで、保存しない（保存するのは説明の文章と、画像のハッシュだけ）
import { dailyLimit, getStore, hashKey } from "@advent/store";
import { explain, explainUpload, type Explained } from "../lib/explain.js";
import { errorResponse, HttpError, json } from "../lib/http.js";

const DAILY_LIMIT = 10;
const PER_IP_LIMIT = 3;
const MAX_IMAGE = 1_500_000; // base64 の長さ（画面では長い辺 512px の JPEG にして送る。ふつうは 100KB ほど）

export async function POST(request: Request): Promise<Response> {
  try {
    let b: { a?: unknown; b?: unknown; model?: unknown; upload?: { image?: unknown; vec?: unknown } };
    try {
      b = await request.json();
    } catch {
      throw new HttpError(400, "JSON で送ってください");
    }
    const ok = (x: unknown): x is string => typeof x === "string" && /^[a-z]+-[0-9A-Za-z.-]{1,40}$/.test(x);
    const model = b.model === "dino" ? "dino" : "clip";
    if (!ok(b.b)) throw new HttpError(400, "b に作品の id を入れてください");

    let run: () => Promise<Explained>;
    let key: string;
    if (b.upload) {
      const { image, vec } = b.upload;
      if (typeof image !== "string" || image.length > MAX_IMAGE || !/^[A-Za-z0-9+/]+=*$/.test(image) || !image.startsWith("/9j/"))
        throw new HttpError(400, "画像は JPEG の base64 で送ってください");
      if (!Array.isArray(vec) || !vec.every((x) => Number.isInteger(x) && x >= -127 && x <= 127)) throw new HttpError(400, "ベクトルが正しくありません");
      const q = Int8Array.from(vec as number[]);
      key = `similar-artwork-search:explain:v1:${model}:upload-${await hashKey(image)}:${b.b}`;
      run = () => explainUpload(image, q, b.b as string, model);
    } else {
      if (!ok(b.a) || b.a === b.b) throw new HttpError(400, "a と b に作品の id を入れてください");
      key = `similar-artwork-search:explain:v1:${model}:${b.a}:${b.b}`;
      run = () => explain(b.a as string, b.b as string, model);
    }

    const store = getStore();
    const cached = await store.get(key);
    if (cached) return json(200, { ...JSON.parse(cached), cached: true });

    const ip = (request.headers.get("x-forwarded-for") ?? "local").split(",")[0].trim();
    const limited = await dailyLimit(store, { app: "similar-artwork-search", ip, total: DAILY_LIMIT, perIp: PER_IP_LIMIT });
    if (limited) return json(429, { error: limited, code: "limit" });

    const r = await run();
    const out = { text: r.text, unmatchedNumbers: r.unmatched, similarity: r.similarity, rank: r.rank };
    await store.set(key, JSON.stringify(out), 7 * 24 * 3600);
    return json(200, out);
  } catch (err) {
    return errorResponse(err);
  }
}
