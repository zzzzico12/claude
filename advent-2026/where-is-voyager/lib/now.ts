// 今の距離（地球から・太陽から）と、電波が片道にかかる時間。Horizons に聞いて1時間保存する
import { getStore } from "@advent/store";
import { CRAFT } from "./craft.js";
import { observe, type Observed } from "./horizons.js";

const KEY = "where-is-voyager:now:v2"; // 星座と太陽から遠ざかる速さを足したので、保存の名前を変える
const TTL = 60 * 60;

export interface NowRow extends Observed {
  key: string;
}

export interface Now {
  at: string;
  rows: NowRow[];
}

export async function getNow(): Promise<Now> {
  const store = getStore();
  const raw = await store.get(KEY);
  if (raw) return JSON.parse(raw) as Now;
  const at = new Date();
  const rows: NowRow[] = [];
  for (const c of CRAFT) {
    try {
      rows.push({ key: c.key, ...(await observe(c.horizons, at)) });
    } catch (err) {
      // はやぶさ2 のように、軌道の予報が切れた探査機は載せない
      console.error(c.key, err);
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  const now = { at: at.toISOString(), rows };
  await store.set(KEY, JSON.stringify(now), TTL);
  return now;
}
