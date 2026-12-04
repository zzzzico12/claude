// 世界中の飛行機の位置を、手元の Mac で3時間ごとに adsb.lol から集め、Upstash Redis に置く（pnpm collect）
// adsb.lol は1回で半径 250 海里の円しか取れないので、飛行機の多いところの円（lib/circles.gen.ts、56個）を3秒おきに順に聞く
// 1日 56回 × 8 = 448回（キーなしの上限 500回に収まる）。公開版（Vercel）はここで置いたものを読むだけ
// 必要な環境変数（advent-2026/.env）：公開版と同じ Upstash の UPSTASH_REDIS_REST_URL・UPSTASH_REDIS_REST_TOKEN（または KV_REST_API_URL・KV_REST_API_TOKEN）
//   ADSBLOL_API_KEY（任意）：adsb.lol のキー
// `pnpm collect --once` で1回だけ集めて終わる。止めるときは Ctrl+C
import { collectWorld, EVERY_S } from "../lib/world.js";

if (!(process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL)) {
  console.error("公開版と同じ Upstash の URL とトークンを .env に入れてください（UPSTASH_REDIS_REST_URL・UPSTASH_REDIS_REST_TOKEN）");
  process.exit(1);
}
const time = () => new Date().toLocaleTimeString("ja-JP");

async function once() {
  const started = Date.now();
  try {
    const w = await collectWorld((s) => console.error(`${time()}  ${s}`));
    console.log(`${time()}  ${w.planes.length}機（行き先 ${Object.keys(w.routes).length}）${Math.round((Date.now() - started) / 1000)}秒`);
  } catch (err) {
    console.error(`${time()}  失敗：${(err as Error).message}`);
  }
}

await once();
if (!process.argv.includes("--once")) setInterval(once, EVERY_S * 1000);
