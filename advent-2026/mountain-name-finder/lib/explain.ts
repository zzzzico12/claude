// 見えている景色の解説（AI）。どの山が見えるか・標高・距離・方位は、サーバーで標高データから計算し直す（画面から送られた数字は使わない）
// AI には、計算した結果（facts）だけから景色を説明させる。数字は照合する
import { checkNumbers, extractNumbers, generateText, ignoreYears } from "@advent/ai";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { inside, panorama, pickLabels, visiblePeaks, type Dem, type Peak } from "./panorama.js";
import { HttpError } from "./http.js";

let cache: { dem: Dem; peaks: Peak[] } | null = null;
export function load() {
  if (cache) return cache;
  const dir = new URL("../public/data/", import.meta.url);
  const meta = JSON.parse(readFileSync(new URL("dem.json", dir), "utf8"));
  const buf = gunzipSync(readFileSync(new URL("dem.bin.gz", dir)));
  const h = new Int16Array(buf.buffer, buf.byteOffset, buf.byteLength / 2);
  cache = { dem: { ...meta, h }, peaks: JSON.parse(readFileSync(new URL("peaks.json", dir), "utf8")) };
  return cache;
}

const DIRS = ["北", "北北東", "北東", "東北東", "東", "東南東", "南東", "南南東", "南", "南南西", "南西", "西南西", "西", "西北西", "北西", "北北西"];
const dirJa = (az: number) => DIRS[Math.round(az / 22.5) % 16];

const SYSTEM = `あなたは山の案内人です。ある場所から見える山並みを、渡したデータ（facts）だけを使って案内します。
- facts の peaks は、標高データから計算して「見える」とした山（方位・距離・標高・見上げる角度）。ここにない山は「見える」と書かない
- 有名な山（富士山・南アルプス・八ヶ岳・北アルプスなど）が入っていれば、どの方角に、どのくらい遠くに見えるかを中心に。山の一般的な特徴（独立峰、日本で2番目に高い など）は一言なら書いてよい
- photo があるときは、写真に写っている範囲（photo.peaks）の山を先に案内する
- 数字は facts のものをそのまま使う（標高は m、距離は km）。新しい数字を作らない。見えるかどうかは天気（かすみ・雲）しだいであることを最後に一言
- 4〜6文。やさしい日本語で。見出し・箇条書きは使わない`;

export async function explainView(lat: number, lon: number, eye: number, name: string, frame: { az: number; hfov: number } | null): Promise<{ text: string; unmatched: string[] }> {
  const { dem, peaks } = load();
  if (!inside(dem, lat, lon)) throw new HttpError(400, "標高データの範囲の外です");
  const p = panorama(dem, lat, lon, { eye });
  const vis = visiblePeaks(dem, p, peaks);
  const labels = pickLabels(vis, 2, 20);
  const row = (v: (typeof vis)[number]) => ({ name: v.name, elevationM: v.ele, direction: dirJa(v.az), azimuthDeg: Math.round(v.az), distanceKm: Math.round(v.dist / 1000), angleDeg: Math.round(v.angle * 10) / 10 });
  const inFrame = frame ? vis.filter((v) => Math.abs(((v.az - frame.az + 540) % 360) - 180) < frame.hfov / 2) : [];
  const facts = {
    place: name,
    eyeAltitudeM: Math.round(p.eyeAlt),
    visiblePeakCount: vis.length,
    farthestKm: vis.length ? Math.round(Math.max(...vis.map((v) => v.dist)) / 1000) : null,
    peaks: labels.map(row),
    photo: frame ? { direction: dirJa(frame.az), azimuthDeg: Math.round(frame.az), widthDeg: Math.round(frame.hfov), peaks: pickLabels(inFrame, 1, 8).map(row) } : null,
  };
  const text = await generateText({ label: "mountain-name-finder/explain", system: SYSTEM, prompt: `facts:\n${JSON.stringify(facts, null, 1)}`, maxTokens: 700 });
  const allowed = extractNumbers(JSON.stringify(facts)).map((n) => n.value);
  const unmatched = checkNumbers(text, allowed, { relTol: 0.02, ignore: (n) => ignoreYears(n) || (Number.isInteger(n.value) && Math.abs(n.value) <= 10) }).unmatched.map((n) => n.raw);
  return { text, unmatched };
}
