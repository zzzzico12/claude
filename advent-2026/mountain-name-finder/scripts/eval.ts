// 評価（pnpm eval）：山の名前が分かっている写真で、正しく名前を付けられた割合
//
// 写真：Wikimedia Commons の、写っている山（P180）と撮影地点（P1259）が構造化データに入っているもの（scripts/collect_photos.py）。
//       写真でないもの（浮世絵・地図など）・山が写っていないものは data/photos-exclude.txt に書いて外す
// 1. 稜線の照らし合わせ（このアプリ）：撮影地点から山並みを計算 → 写真の稜線を取り出す → 照らし合わせ → 写真に入る山に名前を付ける（最大12）
//    正解：写真に写っている山（P180）のどれかに、名前を付けられたか。あわせて「向きが合ったか」（正解の山の方位が、合わせた写真の範囲に入るか）
// 2. くらべる相手：でたらめな向き（正解の山が写真の範囲に入る確率 ＝ 画角 ÷ 360°）
// 3. くらべる相手：Claude だけ（写真と撮影地点の緯度経度を見せて、写っている山の名前を答えさせる）。--no-ai で飛ばす
// 出力：eval/RESULTS.md（手で書いた部分は残す）、data/eval-detail.json
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import jpeg from "jpeg-js";
import { generateText } from "@advent/ai";
import { hfovFrom35mm, match, placeLabels } from "../lib/match.js";
import { azDist, inside, panorama, visiblePeaks, type Dem, type Peak } from "../lib/panorama.js";
import { extractSkyline } from "../lib/skyline.js";

const ROOT = new URL("../", import.meta.url);
const DATA = new URL("data/", ROOT);
const MARK = "<!-- ここから下は手で書いた部分（pnpm eval で作り直しても残る） -->";
const NO_AI = process.argv.includes("--no-ai");

interface Photo {
  title: string;
  file: string;
  page: string;
  license: string;
  artist: string;
  view: [number, number];
  mountains: string[];
  names: string[];
  /** 元の写真の焦点距離（35mm 判）。scripts/photo_exif.py */
  f35?: number | null;
}

const meta = JSON.parse(readFileSync(new URL("public/data/dem.json", ROOT), "utf8"));
const buf = gunzipSync(readFileSync(new URL("public/data/dem.bin.gz", ROOT)));
const dem: Dem = { ...meta, h: new Int16Array(buf.buffer, buf.byteOffset, buf.byteLength / 2) };
const peaks: Peak[] = JSON.parse(readFileSync(new URL("public/data/peaks.json", ROOT), "utf8"));
const byWd = new Map(peaks.filter((p) => p.wd).map((p) => [p.wd!, p]));
const exclude = new Set(
  existsSync(new URL("photos-exclude.txt", DATA))
    ? readFileSync(new URL("photos-exclude.txt", DATA), "utf8")
        .split("\n")
        .map((s) => s.split("#")[0].trim())
        .filter(Boolean)
    : [],
);
const photos = (JSON.parse(readFileSync(new URL("photos.json", DATA), "utf8")) as Photo[]).filter((p) => !exclude.has(p.file) && p.mountains.length && inside(dem, p.view[0], p.view[1]));

/** JPEG → 横 W 画素の RGBA（平均で縮める） */
function load(file: string, W = 480): { rgba: Uint8ClampedArray; w: number; h: number } {
  const img = jpeg.decode(readFileSync(new URL(`photos/${file}`, DATA)), { useTArray: true, maxMemoryUsageInMB: 1024 });
  const s = img.width / W;
  const H = Math.round(img.height / s);
  const out = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      let r = 0,
        g = 0,
        b = 0,
        n = 0;
      for (let yy = Math.floor(y * s); yy < Math.min(img.height, Math.floor((y + 1) * s)); yy++)
        for (let xx = Math.floor(x * s); xx < Math.min(img.width, Math.floor((x + 1) * s)); xx++) {
          const i = (yy * img.width + xx) * 4;
          r += img.data[i];
          g += img.data[i + 1];
          b += img.data[i + 2];
          n++;
        }
      const o = (y * W + x) * 4;
      out[o] = r / n;
      out[o + 1] = g / n;
      out[o + 2] = b / n;
      out[o + 3] = 255;
    }
  return { rgba: out, w: W, h: H };
}

const norm = (s: string) => s.normalize("NFKC").replace(/\s|　|・|山頂|（.*?）|\(.*?\)/g, "");

// Claude の答えは data/claude-answers.json に残して使い回す（評価をやり直すたびに問い合わせない）
const ANS = new URL("claude-answers.json", DATA);
const answers: Record<string, string[]> = existsSync(ANS) ? JSON.parse(readFileSync(ANS, "utf8")) : {};
async function askClaude(p: Photo): Promise<string[]> {
  if (answers[p.file]) return answers[p.file];
  const data = readFileSync(new URL(`photos/${p.file}`, DATA)).toString("base64");
  const text = await generateText({
    label: "mountain-name-finder/eval-claude",
    system: "写真に写っている山の名前を答えます。日本語の山の名前だけを、写っていると思う順に、1行に1つずつ、最大5つ書く。説明は書かない。分からなければ「不明」とだけ書く",
    prompt: [
      { type: "image", source: { type: "base64", media_type: "image/jpeg", data } },
      { type: "text", text: `この写真は、北緯 ${p.view[0].toFixed(4)}°・東経 ${p.view[1].toFixed(4)}° から撮ったものです。写っている山の名前は？` },
    ],
    maxTokens: 1000,
  });
  const out = text
    .split(/\n+/)
    .map((s) => s.replace(/^[-・*\d.\s]+/, "").trim())
    .filter((s) => s && s !== "不明");
  answers[p.file] = out;
  writeFileSync(ANS, JSON.stringify(answers, null, 1));
  return out;
}

const rows: {
  file: string;
  title: string;
  truth: string[];
  labels: string[];
  ok: boolean;
  aimed: boolean;
  quality: number;
  az: number;
  hfov: number;
  truthAz: number;
  claude: string[] | null;
  claudeOk: boolean | null;
  randomP: number;
  knownFov: boolean;
}[] = [];

const debug: unknown[] = [];
for (const ph of photos) {
  const t0 = Date.now();
  const { rgba, w, h } = load(ph.file);
  const sk = extractSkyline(rgba, w, h);
  const p = panorama(dem, ph.view[0], ph.view[1], { eye: 2 });
  const vis = visiblePeaks(dem, p, peaks);
  const hfov = ph.f35 ? hfovFrom35mm(ph.f35, h > w) : null;
  const fit = match(p, sk, { hfov })[0];
  const labels = fit ? placeLabels(fit, sk, vis, 12) : [];
  const truthPeaks = ph.mountains.map((w) => byWd.get(w)!).filter(Boolean);
  const ok = labels.some((l) => (l.wd && ph.mountains.includes(l.wd)) || ph.names.some((n) => norm(n) === norm(l.name)));
  // 向きが合った：写っている山（P180）のどれかの方位が、合わせた写真の範囲に入る
  const truthAzs = truthPeaks.map((t) => azDist(ph.view[0], ph.view[1], t.lat, t.lon).az);
  const truthAz = truthAzs[0];
  const aimed = !!fit && truthAzs.some((a) => Math.abs(((a - fit.az + 540) % 360) - 180) < fit.hfov / 2);
  let claude: string[] | null = null,
    claudeOk: boolean | null = null;
  if (!NO_AI) {
    try {
      claude = await askClaude(ph);
      claudeOk = claude.some((c) => ph.names.some((n) => norm(c).includes(norm(n)) || norm(n).includes(norm(c))));
    } catch (e) {
      console.warn(`Claude：${(e as Error).message}`);
    }
  }
  // 目で確かめるため：写真の稜線と、合わせた向きで計算した稜線（どちらも横 480 画素の行）
  const pred: number[] = [];
  if (fit) {
    const F = w / 2 / Math.tan((fit.hfov / 2) * (Math.PI / 180));
    for (let x = 0; x < w; x += 4) {
      const dx = x - w / 2;
      const az = fit.az + (Math.atan(dx / F) * 180) / Math.PI;
      const i = Math.round((((az % 360) + 360) % 360) / p.azStep) % p.n;
      pred.push(Math.round(h / 2 - Math.tan(((p.sky[i] - fit.tilt) * Math.PI) / 180) * Math.hypot(F, dx)));
    }
  }
  debug.push({ file: ph.file, w, h, sky: Array.from(sk.y).filter((_, i) => i % 4 === 0).map(Math.round), conf: Array.from(sk.conf).filter((_, i) => i % 4 === 0).map((v) => Math.round(v * 10) / 10), pred, labels: labels.map((l) => [l.name, Math.round(l.x), Math.round(l.y)]), truth: ph.names, ok });
  rows.push({ file: ph.file, title: ph.title, truth: ph.names, labels: labels.map((l) => l.name), ok, aimed, quality: fit?.quality ?? 0, az: fit?.az ?? NaN, hfov: fit?.hfov ?? NaN, truthAz, claude, claudeOk, randomP: fit ? fit.hfov / 360 : 0, knownFov: hfov != null });
  console.log(`${ok ? "○" : "×"}${claudeOk == null ? "" : claudeOk ? "○" : "×"} ${ph.names.join("・")}｜照合 ${labels.slice(0, 5).map((l) => l.name).join("・") || "—"}（合い方 ${((fit?.quality ?? 0) * 100).toFixed(0)}%・${Date.now() - t0}ms）${claude ? `｜Claude ${claude.slice(0, 3).join("・")}` : ""}`);
}
writeFileSync(new URL("eval-detail.json", DATA), JSON.stringify(rows, null, 1));
writeFileSync(new URL("eval-debug.json", DATA), JSON.stringify(debug));

const n = rows.length;
const pct = (a: number) => `${Math.round((a / Math.max(1, n)) * 100)}%`;
const okN = rows.filter((r) => r.ok).length,
  aimN = rows.filter((r) => r.aimed).length;
const randomN = rows.reduce((s, r) => s + r.randomP, 0);
const ai = rows.filter((r) => r.claudeOk != null);
const aiN = ai.filter((r) => r.claudeOk).length;
const good = rows.filter((r) => r.quality > 0.5);
const L = [
  "# Day 16 の評価結果",
  "",
  `- 写真：${n}枚（Wikimedia Commons。写っている山 P180 と撮影地点 P1259 が構造化データにあるもの。写真でないもの・山が写っていないものは外した）。写っている山の内訳：${[...new Set(rows.map((r) => r.truth[0]))].map((name) => `${name} ${rows.filter((r) => r.truth[0] === name).length}`).join("・")}`,
  "- 正解：写真に写っている山（P180）のどれかに、名前を付けられたか",
  `- 目の高さは地面から 2 m（写真の撮影地点の高さは分からないので）。写真の画角は、元の写真の情報に焦点距離（35mm 判）があればそれから（${rows.filter((r) => r.knownFov).length}枚）、なければ 8°〜80° を探した`,
  "",
  "| やり方 | 正しく名前を付けた | 向きが合った（正解の山のどれかが写真の範囲に入った） |",
  "| --- | --- | --- |",
  `| 稜線の照らし合わせ（このアプリ） | **${okN}枚（${pct(okN)}）** | ${aimN}枚（${pct(aimN)}） |`,
  `| でたらめな向き（くらべる相手） | — | ${randomN.toFixed(1)}枚（${pct(randomN)}、画角 ÷ 360° の期待値） |`,
  ai.length ? `| Claude だけ（写真＋撮影地点の緯度経度） | ${aiN}枚（${Math.round((aiN / ai.length) * 100)}%） | — |` : "",
  "",
  `- 合い方が 50% より上の写真（${good.length}枚）に絞ると：稜線の照らし合わせ ${good.filter((r) => r.ok).length}枚（${Math.round((good.filter((r) => r.ok).length / Math.max(1, good.length)) * 100)}%）${ai.length ? `、Claude だけ ${good.filter((r) => r.claudeOk).length}枚` : ""}`,
  ai.length ? `- 両方正しい ${rows.filter((r) => r.ok && r.claudeOk).length}枚・照らし合わせだけ ${rows.filter((r) => r.ok && r.claudeOk === false).length}枚・Claude だけ ${rows.filter((r) => !r.ok && r.claudeOk).length}枚・両方まちがい ${rows.filter((r) => !r.ok && r.claudeOk === false).length}枚` : "",
  "",
  "## 写真ごと",
  "",
  "| 写真 | 正解 | 照らし合わせ（合い方） | Claude だけ |",
  "| --- | --- | --- | --- |",
  ...rows.map((r) => `| ${r.title.replace(/^File:/, "").replace(/\|/g, "/").slice(0, 50)} | ${r.truth.join("・")} | ${r.ok ? "○" : "×"} ${r.labels.slice(0, 4).join("・") || "—"}（${Math.round(r.quality * 100)}%） | ${r.claudeOk == null ? "—" : `${r.claudeOk ? "○" : "×"} ${r.claude!.slice(0, 3).join("・")}`} |`),
  "",
].filter((x) => x !== "");
const out = new URL("eval/RESULTS.md", ROOT);
const prev = existsSync(out) ? readFileSync(out, "utf8") : "";
const hand = prev.includes(MARK) ? prev.slice(prev.indexOf(MARK)) : `${MARK}\n\n## 気づいたこと\n\n（結果を見て書く）\n`;
writeFileSync(out, L.join("\n") + "\n\n" + hand);
console.log(L.slice(0, 14).join("\n"));
