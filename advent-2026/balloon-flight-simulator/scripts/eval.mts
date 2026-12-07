// 評価：観測気球の実際の飛行記録（SondeHub）と、同じ時刻・場所から計算した軌跡をくらべる
//
// 風は Open-Meteo の過去の予報（Historical Forecast API、GFS）。画面と同じ WindField・simulate を使う
// くらべ方（どれも、記録の最初の点（時刻・場所・高さ）から計算する）
//   ① アプリ：決め打ちの気球（上昇 5 m/s・30,000 m で破裂・落下 6 m/s）
//   ② 実測の気球：その飛行の実際の上昇の速さ・割れた高さ・落下の速さ（風だけの誤差を見る）
//   ③ 風なし：放した場所に落ちる
//   ④ 地上の風だけ：放したときの地上 10 m の風で、飛んでいた時間だけ流す
// 測るもの
//   - 割れた場所の差（km）：②は割れた時刻、①は割れた点どうし
//   - 落ちた場所の差（km）：記録の最後の点の高さを、計算の軌跡が落ちながら通るところ
//   - 上昇中 15 km の高さを通る場所の差（km、②）
//   - ここに落としたい（⑤）：実際に落ちた場所を狙って、放す場所を探す（実測の気球・放した時刻は実際のもの）。見つけた場所と、本当に放した場所の差（km）
//     地面の高さは、評価では記録の最初・最後の高さを使う（標高 API を呼ばない）
// 使い方：pnpm eval [--limit=N]
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { aim, densityRatio, distAz, simulate, WEATHER_BALLOON, type Balloon, type Flight } from "../lib/sim.js";
import { WindField, type WindSource } from "../lib/wind.js";

type Row = [number, number, number, number]; // 時刻（秒）・緯度・経度・高さ
interface Rec {
  serial: string;
  site: string;
  siteName: string;
  date: string;
  type: string;
  track: Row[];
}

const args = Object.fromEntries(process.argv.slice(2).map((a) => a.replace(/^--/, "").split("=")));
const dir = new URL("../data/", import.meta.url);
const cacheDir = new URL("om-cache/", dir);
mkdirSync(cacheDir, { recursive: true });
const all: Rec[] = JSON.parse(readFileSync(new URL("flights.json", dir), "utf8"));
const flights = all.slice(0, Number(args.limit ?? all.length));

// Open-Meteo：手元に保存し、2 回目からは取りにいかない。混んでいたら（429）1 分待つ
let fetched = 0;
async function omFetch(url: string) {
  const f = new URL(createHash("sha1").update(url).digest("hex") + ".json", cacheDir);
  if (existsSync(f)) return JSON.parse(readFileSync(f, "utf8"));
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url);
    if (res.ok) {
      const j = await res.json();
      const arr = Array.isArray(j) ? j : [j];
      writeFileSync(f, JSON.stringify(arr));
      fetched++;
      await new Promise((r) => setTimeout(r, 1500));
      return arr;
    }
    const body = await res.text();
    if ((res.status === 429 || res.status >= 500) && attempt < 8) {
      console.error(`  Open-Meteo ${res.status}：待ってやり直す ${body.slice(0, 120)}`);
      await new Promise((r) => setTimeout(r, 60_000));
      continue;
    }
    throw new Error(`Open-Meteo ${res.status} ${body.slice(0, 200)}`);
  }
}

/** 記録を、放してから「割れて落ちてくるまで」に切る（同じ番号の気球の、別の日の記録が続いていることがある） */
function clean(track: Row[]): Row[] | null {
  let top = 0;
  for (let i = 1; i < track.length; i++) {
    if (track[i][0] - track[i - 1][0] > 1800) {
      // 30 分以上の空白：それより後は別の飛行とみる
      if (track[top][3] > 15000) return track.slice(0, i);
      return null;
    }
    if (track[i][3] > track[top][3]) top = i;
  }
  // 割れてから 3 時間より後は使わない
  const end = track.findIndex((r) => r[0] > track[top][0] + 3 * 3600);
  let tr = end > 0 ? track.slice(0, end) : track;
  // 放す前：地上で電源を入れてから放すまでの記録がある。300 m 上がる前の、最初の高さ +30 m 以内の最後の点を放した時刻とみる
  const a0 = tr[0][3];
  const rise = tr.findIndex((r) => r[3] > a0 + 300);
  if (rise < 0) return null;
  let s = 0;
  for (let i = rise; i >= 0; i--)
    if (tr[i][3] <= a0 + 30) {
      s = i;
      break;
    }
  tr = tr.slice(s);
  // 落ちたあと：地面に着いてからも電波を出し続ける。割れたあとの最も低い高さ +20 m に初めて入ったところまで
  let t2 = 0;
  for (let i = 1; i < tr.length; i++) if (tr[i][3] > tr[t2][3]) t2 = i;
  const low = Math.min(...tr.slice(t2).map((r) => r[3]));
  const land = tr.findIndex((r, i) => i > t2 && r[3] <= low + 20);
  return land > 0 ? tr.slice(0, land + 1) : tr;
}

const km = (a: { lat: number; lon: number }, b: { lat: number; lon: number }) => distAz(a.lat, a.lon, b.lat, b.lon).dist / 1000;
const P = (r: Row) => ({ lat: r[1], lon: r[2] });

/** 計算の軌跡が、落ちながら高さ h を通るところ */
function downAt(f: Flight, h: number) {
  for (let i = 1; i < f.pts.length; i++) {
    const a = f.pts[i - 1],
      b = f.pts[i];
    if (!b.up && a.alt >= h && b.alt <= h) {
      const k = (a.alt - h) / Math.max(1e-6, a.alt - b.alt);
      return { lat: a.lat + (b.lat - a.lat) * k, lon: a.lon + (b.lon - a.lon) * k, t: a.t + (b.t - a.t) * k };
    }
  }
  return f.landing;
}
function upAt(pts: { lat: number; lon: number; alt: number }[], h: number) {
  for (let i = 1; i < pts.length; i++) if (pts[i - 1].alt < h && pts[i].alt >= h) return pts[i];
  return null;
}

/** 実際の上昇の速さ・割れた高さ・落下の速さ（10 km より下の落下を、地上の速さに直した中央値） */
function measured(tr: Row[]): Balloon {
  let top = 0;
  for (let i = 1; i < tr.length; i++) if (tr[i][3] > tr[top][3]) top = i;
  const ascent = (tr[top][3] - tr[0][3]) / Math.max(1, tr[top][0] - tr[0][0]);
  const ds: number[] = [];
  for (let i = top + 1; i < tr.length; i++) {
    const dt = tr[i][0] - tr[i - 1][0],
      dz = tr[i - 1][3] - tr[i][3];
    if (dt > 0 && dt < 120 && tr[i][3] < 10_000 && dz > 0) ds.push((dz / dt) * Math.sqrt(densityRatio(tr[i][3])));
  }
  ds.sort((a, b) => a - b);
  return { ascent, burst: tr[top][3], descent: ds.length ? ds[Math.floor(ds.length / 2)] : WEATHER_BALLOON.descent };
}

const day = (t: number) => new Date(t).toISOString().slice(0, 10);
interface Out {
  serial: string;
  site: string;
  date: string;
  real: { ascent: number; burst: number; descent: number; minutes: number; driftKm: number; burstKm: number };
  app: { burstKm: number; landKm: number; minutes: number };
  meas: { burstKm: number; landKm: number; up15Km: number | null };
  aim: { launchKm: number; missKm: number; tries: number } | null;
  noWindKm: number;
  surfaceKm: number;
  windRequests: number;
}
const out: Out[] = [];
for (const [n, rec] of flights.entries()) {
  const tr = clean(rec.track);
  if (!tr || tr.length < 100) {
    console.error(`${n + 1}/${flights.length} ${rec.serial}：記録が途切れていて使えない`);
    continue;
  }
  const first = tr[0],
    last = tr[tr.length - 1];
  const t0 = first[0] * 1000;
  const src: WindSource = { kind: "historical", start: day(t0 - 3600_000), end: day(t0 + 9 * 3600_000) };
  const field = new WindField(src, omFetch);
  const start = { lat: first[1], lon: first[2], alt: first[3], t: t0 };
  const mb = measured(tr);
  let top = 0;
  for (let i = 1; i < tr.length; i++) if (tr[i][3] > tr[top][3]) top = i;
  try {
    const app = await simulate(field, start, WEATHER_BALLOON);
    const meas = await simulate(field, start, mb);
    // 地上の風だけ：放した時刻・場所の、いちばん下（地上 10 m）の風
    const w = field.sample(first[1], first[2], -1e6, t0)!;
    const dur = last[0] - first[0];
    const M = (6_371_000 * Math.PI) / 180;
    const sfc = { lat: first[1] + (w[1] * dur) / M, lon: first[2] + (w[0] * dur) / (M * Math.cos((first[1] * Math.PI) / 180)) };
    // ②の割れた時刻での位置
    const mBurst = meas.burst;
    const realUp15 = upAt(tr.map((r) => ({ lat: r[1], lon: r[2], alt: r[3] })), 15_000);
    const measUp15 = upAt(meas.pts, 15_000);
    const o: Out = {
      serial: rec.serial,
      site: rec.siteName,
      date: rec.date,
      real: { ascent: mb.ascent, burst: mb.burst, descent: mb.descent, minutes: dur / 60, driftKm: km(P(first), P(last)), burstKm: km(P(first), P(tr[top])) },
      app: { burstKm: km(app.burst, P(tr[top])), landKm: km(downAt(app, last[3]), P(last)), minutes: (downAt(app, last[3]).t - t0) / 60_000 },
      meas: { burstKm: km(mBurst, P(tr[top])), landKm: km(downAt(meas, last[3]), P(last)), up15Km: realUp15 && measUp15 ? km(realUp15, measUp15) : null },
      aim: null,
      noWindKm: km(P(first), P(last)),
      surfaceKm: km(sfc, P(last)),
      windRequests: field.requests,
    };
    // ⑤ ここに落としたい：実際に落ちた場所を狙う。地面の高さは、狙う場所＝記録の最後の高さ、放す場所＝記録の最初の高さ
    if (!args["no-aim"]) {
      // aim は、最初に狙う場所（1 点）、次に放す場所の候補（1 点）、そのあと着地の判定（たくさんの点）の地面の高さを聞く
      let calls = 0;
      const ground = async (la: number[]) => la.map(() => (la.length === 1 && calls++ > 0 ? first[3] : last[3]));
      const r = await aim(field, P(last), t0, mb, { ground });
      o.aim = { launchKm: km(r.flight.launch, P(first)), missKm: r.miss / 1000, tries: r.tries };
    }
    out.push(o);
    console.error(
      `${n + 1}/${flights.length} ${rec.serial} ${rec.siteName.slice(0, 24)}：流された ${o.real.driftKm.toFixed(0)} km → 差 アプリ ${o.app.landKm.toFixed(1)} / 実測 ${o.meas.landKm.toFixed(1)} / 風なし ${o.noWindKm.toFixed(0)} / 地上の風 ${o.surfaceKm.toFixed(0)} km（新しく取得 ${fetched}）`,
    );
  } catch (e) {
    console.error(`${n + 1}/${flights.length} ${rec.serial}：${e instanceof Error ? e.message : e}`);
    if (String(e).includes("429")) break;
  }
}
writeFileSync(new URL("eval-detail.json", dir), JSON.stringify(out, null, 1));

// ---------- まとめ ----------
const med = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : NaN;
};
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
const pct = (xs: number[], k: number) => [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(xs.length * k))];
const line = (name: string, xs: number[]) => `| ${name} | ${med(xs).toFixed(1)} | ${mean(xs).toFixed(1)} | ${pct(xs, 0.9).toFixed(1)} |`;
const within = (xs: number[], k: number) => `${Math.round((xs.filter((x) => x <= k).length / xs.length) * 100)}%`;
const report = [
  `飛行 ${out.length} 本（${new Set(out.map((o) => o.site)).size} か所の観測所）。実際に流された距離（最初の点→最後の点）：中央値 ${med(out.map((o) => o.real.driftKm)).toFixed(0)} km`,
  `実際の気球：上昇 中央値 ${med(out.map((o) => o.real.ascent)).toFixed(1)} m/s・割れた高さ ${med(out.map((o) => o.real.burst)).toFixed(0)} m・落下（地上の速さに直して） ${med(out.map((o) => o.real.descent)).toFixed(1)} m/s`,
  "",
  "落ちた場所の差（km）",
  "",
  "| やり方 | 中央値 | 平均 | 9割がこれ以内 |",
  "| --- | --- | --- | --- |",
  line("① アプリ（決め打ちの気球）", out.map((o) => o.app.landKm)),
  line("② 実測の気球（風だけの誤差）", out.map((o) => o.meas.landKm)),
  line("③ 風なし（放した場所）", out.map((o) => o.noWindKm)),
  line("④ 地上の風だけ", out.map((o) => o.surfaceKm)),
  "",
  `10 km 以内に落ちた割合：① ${within(out.map((o) => o.app.landKm), 10)}・② ${within(out.map((o) => o.meas.landKm), 10)}・③ ${within(out.map((o) => o.noWindKm), 10)}・④ ${within(out.map((o) => o.surfaceKm), 10)}`,
  `割れた場所の差（中央値）：① ${med(out.map((o) => o.app.burstKm)).toFixed(1)} km・② ${med(out.map((o) => o.meas.burstKm)).toFixed(1)} km。上昇中 15 km の高さを通る場所の差（②）：${med(out.map((o) => o.meas.up15Km).filter((v): v is number => v != null)).toFixed(1)} km`,
  ...(out.some((o) => o.aim)
    ? [
        `ここに落としたい（⑤、実際に落ちた場所を狙い、実測の気球で放す場所を探す）：見つけた場所と本当に放した場所の差 中央値 ${med(out.filter((o) => o.aim).map((o) => o.aim!.launchKm)).toFixed(1)} km（10 km 以内 ${within(out.filter((o) => o.aim).map((o) => o.aim!.launchKm), 10)}）。狙いとのずれ（計算の中）中央値 ${med(out.filter((o) => o.aim).map((o) => o.aim!.missKm)).toFixed(2)} km、飛ばし直し 中央値 ${med(out.filter((o) => o.aim).map((o) => o.aim!.tries))} 回`,
      ]
    : []),
  `飛んでいた時間（記録の最後の高さまで）：実際 中央値 ${med(out.map((o) => o.real.minutes)).toFixed(0)} 分・① ${med(out.map((o) => o.app.minutes)).toFixed(0)} 分`,
].join("\n");
console.log(report);
writeFileSync(new URL("eval-summary.md", dir), report + "\n");
