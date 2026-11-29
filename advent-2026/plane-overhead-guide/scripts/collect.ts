// 世界中の飛行機の位置を、手元の Mac で2分ごとに OpenSky から取り、Upstash Redis に置く（pnpm collect）
// OpenSky は AWS などのクラウドからの接続を止めるので、公開版（Vercel）からは聞けない。公開版はここで置いたものを読むだけ
// 必要な環境変数（advent-2026/.env）：OPENSKY_CLIENT_ID・OPENSKY_CLIENT_SECRET、
//   公開版と同じ Upstash の UPSTASH_REDIS_REST_URL・UPSTASH_REDIS_REST_TOKEN（または KV_REST_API_URL・KV_REST_API_TOKEN）
// 止めるときは Ctrl+C。1日ずっと動かしても 720回 × 4 = 2,880 クレジット（上限 4,000）
import { collectWorld } from "../lib/world.js";

const EVERY_MS = 120_000;
if (!(process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL)) {
  console.error("公開版と同じ Upstash の URL とトークンを .env に入れてください（UPSTASH_REDIS_REST_URL・UPSTASH_REDIS_REST_TOKEN）");
  process.exit(1);
}

async function once() {
  const started = Date.now();
  try {
    const w = await collectWorld();
    const withTrail = Object.values(w.trails).filter((t) => t.length >= 4).length;
    console.log(`${new Date().toLocaleTimeString("ja-JP")}  ${w.planes.length}機（行き先 ${Object.keys(w.routes).length}・軌跡 ${withTrail}）${Math.round((Date.now() - started) / 100) / 10}秒`);
  } catch (err) {
    console.error(`${new Date().toLocaleTimeString("ja-JP")}  失敗：${(err as Error).message}`);
  }
}

await once();
setInterval(once, EVERY_MS);
