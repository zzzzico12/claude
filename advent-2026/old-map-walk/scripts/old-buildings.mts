// 昔の建物を立ち上げるデータを作る（pnpm old-buildings）
//
// 1. 昔の建物の形：NYPL Building Inspector（CC0。ボランティアが 1890 年代の地図帳からなぞった外形）
// 2. 階数：同じ場所の 1890 年代のサンボーンの火災保険地図帳には、建物ごとに「3」「4B」（4 階＋地下）のような階数が書いてある。
//    建物のあるところを IIIF で切り出し、Claude に「階数の書き込みと、その位置（画素）」を読ませる（構造化出力）
// 3. 読んだ位置を、位置合わせの 1 次式で緯度経度にし、その点を含む建物の形に割り当てる（コード）
// 4. public/data/old-buildings.json（外形・階数・材質・年）
//
// 範囲は AREAS（中心から RADIUS m）。切り出した画像と AI の答えは data/ にキャッシュ
import { generateObject } from "@advent/ai";
import { createReadStream, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { z } from "zod";
import { AREAS, RADIUS } from "../lib/areas.js";
import { applyAffine, distM, fitAffine, fitInverse, type Gcp } from "../lib/geo.js";

const UA = "advent-2026/old-map-walk (https://github.com/zzzzico12/claude)";
const dir = new URL("../", import.meta.url);
/** 切り出す大きさ（元の画像の画素）と、AI に渡す大きさ */
const CELL = 1000,
  SEND = 1000;

type Sheet = {
  id: string;
  year: number;
  publisher: string;
  title: string;
  map: { resource: { id: string; width: number; height: number }; gcps: { resource: [number, number]; geo: [number, number] }[]; resourceMask: [number, number][] };
};
type Fp = { id: string; year: number; ring: [number, number][]; c: [number, number]; material: string };

const inPoly = ([x, y]: [number, number], ring: [number, number][]) => {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i],
      [xj, yj] = ring[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
};
const centroid = (ring: [number, number][]): [number, number] => {
  const n = ring.length - 1;
  let x = 0,
    y = 0;
  for (let i = 0; i < n; i++) {
    x += ring[i][0];
    y += ring[i][1];
  }
  return [x / n, y / n];
};
const MATERIAL: Record<string, string> = { pink: "brick", yellow: "frame", blue: "stone", green: "brick", gray: "brick", grey: "brick" };

// ---------- 1. 昔の建物の形 ----------
async function footprints(): Promise<Fp[]> {
  const out: Fp[] = [];
  const rl = createInterface({ input: createReadStream(new URL("data/footprints/building-inspector/building-inspector.objects.ndjson", dir)) });
  for await (const line of rl) {
    if (!line.includes('"Polygon"')) continue;
    const o = JSON.parse(line);
    if (o.type !== "st:Building" || o.data?.borough !== "Manhattan" || o.validSince < 1885 || o.validSince > 1899) continue;
    const ring = o.geometry.coordinates[0] as [number, number][];
    const c = centroid(ring);
    if (!AREAS.some((a) => distM([a.lon, a.lat], c) < RADIUS)) continue;
    out.push({ id: String(o.id), year: o.validSince, ring, c, material: MATERIAL[o.data.colors?.[0]] ?? "brick" });
  }
  return out;
}

// ---------- 2. 階数を読む ----------
const Read = z.object({
  labels: z.array(
    z.object({
      x: z.number().describe("書き込みの中心の x（この画像の画素）"),
      y: z.number().describe("書き込みの中心の y（この画像の画素）"),
      text: z.string().describe("書いてあるとおり（例：3、4B、5BSC、2½）"),
      stories: z.number().int().describe("階数（先頭の数字。½ は切り捨て）"),
      basement: z.boolean().describe("B（地下）が付いているか"),
    }),
  ),
});
const SYSTEM = `1890 年代のサンボーン社の火災保険地図（ニューヨーク）の一部の画像から、建物ごとの「階数の書き込み」を読む係です。
- 階数は建物の中の、通りに近い角に小さく書かれた数字（例：「3」「4B」「5BSC」「2½」）。B は地下、S・C は地下の種類
- 番地（通りに沿って並ぶ数字：123、125…）、区画の番号、寸法（25' など）、ホースの長さ、街区の番号（大きな太字）は階数ではないので読まない
- 1 つの建物に階数が 2 つあれば両方
- 位置は、その書き込みの中心の画素（この画像の左上が 0,0）
- 読めないもの・自信がないものは入れない`;

async function readCell(sheet: Sheet, x0: number, y0: number, w: number, h: number) {
  const key = `${sheet.id}_${x0}_${y0}_${w}_${h}`;
  const cacheDir = new URL("data/stories/", dir);
  mkdirSync(cacheDir, { recursive: true });
  const jf = new URL(`${key}.json`, cacheDir);
  if (existsSync(jf)) return JSON.parse(readFileSync(jf, "utf8")) as z.infer<typeof Read> & { scale: number };
  const sendW = Math.min(SEND, w);
  const url = `${sheet.map.resource.id}/${x0},${y0},${w},${h}/${sendW},/0/default.jpg`;
  const r = await fetch(url, { headers: { "User-Agent": UA } });
  if (!r.ok) throw new Error(`IIIF ${r.status} ${url}`);
  const b64 = Buffer.from(await r.arrayBuffer()).toString("base64");
  const res = await generateObject({
    label: "old-map-walk/stories",
    system: SYSTEM,
    prompt: [
      { type: "image", source: { type: "base64", media_type: "image/jpeg", data: b64 } },
      { type: "text", text: `画像の大きさ：幅 ${sendW} 画素。階数の書き込みをすべて読んでください。` },
    ],
    schema: Read,
    maxTokens: 6000,
  });
  const out = { ...res, scale: w / sendW };
  writeFileSync(jf, JSON.stringify(out));
  return out;
}

async function main() {
  const fps = await footprints();
  console.error(`昔の建物の形：${fps.length} 棟（1885〜1899 年・${AREAS.map((a) => a.name).join("・")} の半径 ${RADIUS} m）`);
  const sheets: Sheet[] = JSON.parse(readFileSync(new URL("public/data/maps.json", dir), "utf8"));
  const sanborn = sheets.filter((s) => /Sanborn/.test(s.publisher) && s.year >= 1885 && s.year <= 1899);

  // 建物ごとに、その中心を含むサンボーンの地図（建物の年に近い版）を決める
  type Plan = { sheet: Sheet; inv: (ll: [number, number]) => [number, number]; fwd: (px: [number, number]) => [number, number]; fps: { fp: Fp; px: [number, number] }[] };
  const plans = new Map<string, Plan>();
  const prepared = sanborn.flatMap((s) => {
    const gcps: Gcp[] = s.map.gcps.map((g) => ({ px: g.resource, geo: g.geo }));
    const t = fitAffine(gcps),
      inv = fitInverse(gcps);
    return t && inv ? [{ s, inv, fwd: (px: [number, number]) => applyAffine(t, px) }] : [];
  });
  let noSheet = 0;
  for (const fp of fps) {
    const cands = prepared
      .map((p) => ({ p, px: p.inv(fp.c) }))
      .filter(({ p, px }) => inPoly(px, p.s.map.resourceMask))
      .sort((a, b) => Math.abs(a.p.s.year - fp.year) - Math.abs(b.p.s.year - fp.year));
    if (!cands.length) {
      noSheet++;
      continue;
    }
    const { p, px } = cands[0];
    if (!plans.has(p.s.id)) plans.set(p.s.id, { sheet: p.s, inv: p.inv, fwd: p.fwd, fps: [] });
    plans.get(p.s.id)!.fps.push({ fp, px });
  }
  // 切り出す区画（建物のある区画だけ）
  const cells: { plan: Plan; x0: number; y0: number; w: number; h: number }[] = [];
  for (const plan of plans.values()) {
    const { width: W, height: H } = plan.sheet.map.resource;
    const used = new Set(plan.fps.map(({ px }) => `${Math.floor(px[0] / CELL)},${Math.floor(px[1] / CELL)}`));
    for (const k of used) {
      const [i, j] = k.split(",").map(Number);
      const x0 = i * CELL,
        y0 = j * CELL;
      cells.push({ plan, x0, y0, w: Math.min(CELL, W - x0), h: Math.min(CELL, H - y0) });
    }
  }
  console.error(`サンボーンの地図 ${plans.size} 枚・切り出し ${cells.length} 区画（地図のない建物 ${noSheet}）`);
  if (process.argv.includes("--plan")) return;

  // 読む（3 本同時）
  const reads: { plan: Plan; ll: [number, number]; stories: number; basement: boolean; text: string }[] = [];
  let next = 0,
    done = 0;
  await Promise.all(
    Array.from({ length: 3 }, async () => {
      while (next < cells.length) {
        const c = cells[next++];
        try {
          const r = await readCell(c.plan.sheet, c.x0, c.y0, c.w, c.h);
          for (const l of r.labels) {
            const px: [number, number] = [c.x0 + l.x * r.scale, c.y0 + l.y * r.scale];
            if (px[0] < 0 || px[1] < 0 || px[0] > c.x0 + c.w || px[1] > c.y0 + c.h) continue;
            reads.push({ plan: c.plan, ll: c.plan.fwd(px), stories: l.stories, basement: l.basement, text: l.text });
          }
        } catch (e) {
          console.error(`  失敗：${e instanceof Error ? e.message : e}`);
        }
        if (++done % 10 === 0) console.error(`  ${done} / ${cells.length}`);
      }
    }),
  );

  // 3. 割り当て：書き込みの点を含む建物。なければ 6 m 以内でいちばん近い建物の中心
  const byFp = new Map<string, { stories: number[]; basement: boolean; sheet: string; sheetYear: number; texts: string[] }>();
  const all = [...plans.values()].flatMap((p) => p.fps.map((f) => f.fp));
  let unassigned = 0;
  for (const r of reads) {
    if (r.stories < 1 || r.stories > 30) continue;
    let fp = all.find((f) => inPoly(r.ll, f.ring));
    if (!fp) {
      const near = all.map((f) => ({ f, d: distM(f.c, r.ll) })).sort((a, b) => a.d - b.d)[0];
      if (near && near.d < 6) fp = near.f;
    }
    if (!fp) {
      unassigned++;
      continue;
    }
    const e = byFp.get(fp.id) ?? { stories: [], basement: false, sheet: r.plan.sheet.id, sheetYear: r.plan.sheet.year, texts: [] };
    e.stories.push(r.stories);
    e.basement ||= r.basement;
    e.texts.push(r.text);
    byFp.set(fp.id, e);
  }
  const out = all.map((fp) => {
    const e = byFp.get(fp.id);
    return {
      id: fp.id,
      year: fp.year,
      ring: fp.ring.map(([x, y]) => [Math.round(x * 1e6) / 1e6, Math.round(y * 1e6) / 1e6]),
      // 1 つの建物に書き込みがいくつかあれば、いちばん高いもの（建物の高い部分）
      stories: e ? Math.max(...e.stories) : null,
      basement: e?.basement ?? false,
      material: fp.material,
      sheet: e?.sheet ?? null,
      sheetYear: e?.sheetYear ?? null,
      texts: e?.texts ?? [],
    };
  });
  writeFileSync(new URL("public/data/old-buildings.json", dir), JSON.stringify(out));
  const n = out.filter((o) => o.stories != null).length;
  console.error(`書き込み ${reads.length} 個（建物に割り当てられなかった ${unassigned}）→ 階数が分かった建物 ${n} / ${out.length}（${((100 * n) / out.length).toFixed(1)}%）`);
}

await main();
