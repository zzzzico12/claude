// 評価（見える場所マップ）：計算した「山頂が見える場所」が、実際に山が見えた場所と合うか
//
// 見える＝その山の頂上付近が見える（lib/viewshed.ts）
// 1. 写真：その山が写った写真（Commons、写っているもの＋撮影地点つき）の撮影地点のうち、何割が「見える」に入るか（当たりの割合）
//    くらべる：ほかの山の写真の撮影地点（その山から同じ 2〜250 km）のうち、何割が「見える」に入るか（地図をでたらめに塗ってもこのくらい、の目安）
//    写真の撮影地点の座標はずれていることがあるので、まわり 1 マス（約 150〜185 m）に見えるマスがあれば「見える」とした場合も出す
// 2. 地名：「富士見」の付く場所（OpenStreetMap）のうち、何割が富士山の「見える」に入るか。くらべる：ふつうの地名（place=*）
// 使い方：pnpm eval-views（先に pnpm collect-views）
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { load } from "../lib/explain.js";
import { azDist, type Peak } from "../lib/panorama.js";
import { viewshed, type Viewshed } from "../lib/viewshed.js";

const { dem, peaks } = load();
const dir = new URL("../data/", import.meta.url);
const views: { title: string; wd: string; name: string; view: [number, number] }[] = JSON.parse(readFileSync(new URL("views.json", dir), "utf8"));
const fj: { fujimi: { name: string; kind: string; lat: number; lon: number }[]; places: { name: string; kind: string; lat: number; lon: number }[] } = JSON.parse(readFileSync(new URL("fujimi.json", dir), "utf8"));
// 富士山の眺めの分類（Commons）から集めた、撮影地点つきの写真（あれば）
const catPath = new URL("views-fuji-cat.json", dir);
const fujiCat: typeof views = existsSync(catPath) ? JSON.parse(readFileSync(catPath, "utf8")) : [];
const byWd = new Map(peaks.filter((p) => p.wd).map((p) => [p.wd!, p]));

const cellOf = (lat: number, lon: number) => {
  const y = Math.floor((dem.lat1 - lat) / dem.step),
    x = Math.floor((lon - dem.lon0) / dem.step);
  return y < 0 || x < 0 || y >= dem.rows || x >= dem.cols ? null : { y, x };
};
/** そのマス（near ならまわり 1 マスも）が見えるか */
function seen(v: Viewshed, lat: number, lon: number, near = false): boolean | null {
  const c = cellOf(lat, lon);
  if (!c) return null;
  const r = near ? 1 : 0;
  for (let dy = -r; dy <= r; dy++)
    for (let dx = -r; dx <= r; dx++) {
      const y = c.y + dy,
        x = c.x + dx;
      if (y >= 0 && x >= 0 && y < dem.rows && x < dem.cols && v.vis[y * dem.cols + x]) return true;
    }
  return false;
}
const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : "-");
const inRange = (p: Peak, lat: number, lon: number) => {
  const d = azDist(p.lat, p.lon, lat, lon).dist;
  return d >= 2000 && d <= 250_000;
};

// ---------- 1. 写真 ----------
const groups = new Map<string, typeof views>();
for (const v of views) groups.set(v.wd, [...(groups.get(v.wd) ?? []), v]);
// 同じ写真が複数の山に入っていることがある。撮影地点が同じ写真は 1 つに（同じ人が同じ場所で何枚も撮っているので）
const uniq = (xs: typeof views) => [...new Map(xs.map((x) => [`${x.view[0].toFixed(4)},${x.view[1].toFixed(4)}`, x])).values()];
const rows: string[] = [];
const detail: Record<string, unknown>[] = [];
let sumHit = 0,
  sumN = 0,
  sumCtl = 0,
  sumCtlN = 0;
for (const [wd, xs0] of [...groups.entries()].sort((a, b) => b[1].length - a[1].length)) {
  const pk = byWd.get(wd);
  if (!pk) continue;
  const xs = uniq(xs0.filter((x) => inRange(pk, x.view[0], x.view[1])));
  if (xs.length < 10) continue;
  const v = viewshed(dem, pk);
  const hit = xs.filter((x) => seen(v, x.view[0], x.view[1])).length;
  const hitNear = xs.filter((x) => seen(v, x.view[0], x.view[1], true)).length;
  // くらべる：ほかの山の写真の撮影地点（この山の写真に入っていないもの）
  const mine = new Set(xs0.map((x) => x.title));
  const ctl = uniq(views.filter((x) => x.wd !== wd && !mine.has(x.title) && inRange(pk, x.view[0], x.view[1])));
  const ctlHit = ctl.filter((x) => seen(v, x.view[0], x.view[1])).length;
  rows.push(`| ${pk.name}（${pk.ele.toLocaleString()} m） | ${xs.length} | **${pct(hit, xs.length)}** | ${pct(hitNear, xs.length)} | ${pct(ctlHit, ctl.length)}（${ctl.length} か所） | ${pct(v.visible, v.total)} |`);
  sumHit += hit;
  sumN += xs.length;
  sumCtl += ctlHit;
  sumCtlN += ctl.length;
  const misses = xs.filter((x) => !seen(v, x.view[0], x.view[1], true)).map((x) => ({ title: x.title, view: x.view, km: Math.round(azDist(pk.lat, pk.lon, x.view[0], x.view[1]).dist / 1000) }));
  detail.push({ peak: pk.name, wd, n: xs.length, hit, hitNear, ctl: ctl.length, ctlHit, land: v.visible / v.total, misses });
  console.error(`${pk.name}：写真 ${xs.length}、見える ${hit}（まわり1マス ${hitNear}）、ほかの山の写真 ${ctl.length} のうち ${ctlHit}`);
}

// ---------- 1b. 富士山の眺めの分類の写真 ----------
let catRow = "";
if (fujiCat.length) {
  const fk = byWd.get("Q39231")!;
  const v = viewshed(dem, fk);
  const xs = uniq(fujiCat.filter((x) => inRange(fk, x.view[0], x.view[1])));
  const hit = xs.filter((x) => seen(v, x.view[0], x.view[1])).length;
  const hitNear = xs.filter((x) => seen(v, x.view[0], x.view[1], true)).length;
  catRow = `| 富士山（Commons の「富士山の眺め」の分類の写真） | ${xs.length} | **${pct(hit, xs.length)}** | ${pct(hitNear, xs.length)} | （上と同じ） | ${pct(v.visible, v.total)} |`;
  detail.push({ peak: "富士山（眺めの分類）", n: xs.length, hit, hitNear, misses: xs.filter((x) => !seen(v, x.view[0], x.view[1], true)).map((x) => ({ title: x.title, view: x.view, km: Math.round(azDist(fk.lat, fk.lon, x.view[0], x.view[1]).dist / 1000) })) });
  console.error(`富士山（眺めの分類）：写真 ${xs.length}、見える ${hit}（まわり1マス ${hitNear}）`);
}

// ---------- 2. 富士見 ----------
const fuji = byWd.get("Q39231")!;
const vf = viewshed(dem, fuji);
// 同じ名前で近い場所（バス停の上り・下り、道の何本かの線など）は 1 つに（0.01° ≒ 1 km のマス）
const dedupe = <T extends { name: string; lat: number; lon: number }>(xs: T[]) => [...new Map(xs.map((p) => [`${p.name}|${p.lat.toFixed(2)}|${p.lon.toFixed(2)}`, p])).values()];
const fIn = dedupe(fj.fujimi.filter((p) => cellOf(p.lat, p.lon) && inRange(fuji, p.lat, p.lon)));
const pIn = dedupe(fj.places).filter((p) => cellOf(p.lat, p.lon) && inRange(fuji, p.lat, p.lon) && !p.name?.includes("富士見"));
const fHit = fIn.filter((p) => seen(vf, p.lat, p.lon)).length;
const pHit = pIn.filter((p) => seen(vf, p.lat, p.lon)).length;
// 距離で分ける（近いほど見えやすいので、距離の違いでないことを確かめる）
const bands = [
  [2, 50],
  [50, 100],
  [100, 250],
] as const;
const bandRows = bands.map(([a, b]) => {
  const inB = (p: { lat: number; lon: number }) => {
    const d = azDist(fuji.lat, fuji.lon, p.lat, p.lon).dist / 1000;
    return d >= a && d < b;
  };
  const f = fIn.filter(inB),
    q = pIn.filter(inB);
  return `| ${a}〜${b} km | ${pct(f.filter((p) => seen(vf, p.lat, p.lon)).length, f.length)}（${f.length}） | ${pct(q.filter((p) => seen(vf, p.lat, p.lon)).length, q.length)}（${q.length}） |`;
});
const fMiss = fIn.filter((p) => !seen(vf, p.lat, p.lon, true)).map((p) => ({ ...p, km: Math.round(azDist(fuji.lat, fuji.lon, p.lat, p.lon).dist / 1000) }));

const report = [
  "### 1. 山が写った写真の撮影地点",
  "",
  "| 山 | 写真の撮影地点 | 見えるに入った | まわり1マスまで | くらべる：ほかの山の写真の撮影地点 | 範囲の陸で見える割合 |",
  "| --- | --- | --- | --- | --- | --- |",
  ...rows,
  `| **合わせて** | ${sumN} | **${pct(sumHit, sumN)}** |  | ${pct(sumCtl, sumCtlN)} |  |`,
  ...(catRow ? [catRow] : []),
  "",
  "### 2. 「富士見」の付く場所",
  "",
  `富士山から 2〜250 km の「富士見」の付く場所 ${fIn.length} か所のうち、富士山が見えるに入ったのは **${pct(fHit, fIn.length)}**。くらべる：ふつうの地名 ${pIn.length} か所では ${pct(pHit, pIn.length)}`,
  "",
  "| 富士山からの距離 | 富士見（か所） | ふつうの地名（か所） |",
  "| --- | --- | --- |",
  ...bandRows,
].join("\n");
console.log(report);
writeFileSync(new URL("eval-views.md", dir), report + "\n");
writeFileSync(new URL("eval-views-detail.json", dir), JSON.stringify({ photos: detail, fujimiMisses: fMiss }, null, 1));
