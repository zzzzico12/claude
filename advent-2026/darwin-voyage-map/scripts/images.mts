// 寄港地の絵と写真を集める（pnpm images）→ data/images.json
//
// 1. 当時の絵：Wikimedia Commons の航海の絵のカテゴリ（マーテンスのスケッチ・フィッツロイの『航海記』の挿絵・『ビーグル号航海の動物学』の図など）を
//    たどり、パブリックドメインのものだけ。題名と説明に出てくる地名を、本文の地名の一覧（寄港地の場所の、本文の書き方・今の名前）で引いて寄港地に割り当てる
// 2. 今の写真：寄港地の場所の Wikidata の代表画像（P18）。ライセンスと作者は Commons の情報をそのまま出す
import { generateObject } from "@advent/ai";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { z } from "zod";

const UA = "advent-2026/darwin-voyage-map (https://github.com/zzzzico12/claude)";
const dir = new URL("../", import.meta.url);
const CATS = ["Illustrations of Voyage of the Beagle", "Voyage of the Beagle", "Beagle sketchbook I", "The Zoology of the Voyage of H.M.S. Beagle"];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function api(params: Record<string, string>) {
  const url = `https://commons.wikimedia.org/w/api.php?${new URLSearchParams({ format: "json", formatversion: "2", ...params })}`;
  for (let k = 0; ; k++) {
    const r = await fetch(url, { headers: { "User-Agent": UA } });
    if (r.ok) {
      await sleep(400);
      return r.json();
    }
    if (k >= 3) throw new Error(`${r.status}`);
    await sleep(4000 * (k + 1));
  }
}
const strip = (s: string) => (s ?? "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

export interface Img {
  file: string;
  thumb: string;
  w: number;
  h: number;
  title: string;
  desc: string;
  date: string;
  artist: string;
  license: string;
  page: string;
  kind: "old" | "now";
}

async function info(titles: string[]): Promise<Img[]> {
  const out: Img[] = [];
  for (let k = 0; k < titles.length; k += 50) {
    const d = await api({ action: "query", titles: titles.slice(k, k + 50).join("|"), prop: "imageinfo", iiprop: "url|extmetadata|size", iiurlwidth: "640", iiextmetadatafilter: "DateTimeOriginal|ImageDescription|Artist|LicenseShortName|ObjectName" });
    for (const p of d.query?.pages ?? []) {
      const ii = p.imageinfo?.[0];
      if (!ii?.thumburl) continue;
      const m = ii.extmetadata ?? {};
      out.push({
        file: p.title,
        thumb: ii.thumburl,
        w: ii.thumbwidth,
        h: ii.thumbheight,
        title: strip(m.ObjectName?.value) || p.title.replace(/^File:/, "").replace(/\.[a-z]+$/i, ""),
        desc: strip(m.ImageDescription?.value).slice(0, 300),
        date: strip(m.DateTimeOriginal?.value).slice(0, 40),
        artist: strip(m.Artist?.value).slice(0, 120),
        license: strip(m.LicenseShortName?.value),
        page: ii.descriptionurl,
        kind: "old",
      });
    }
  }
  return out;
}

// ---------- 1. 当時の絵 ----------
const files = new Set<string>();
const seenCats = new Set<string>();
async function crawl(cat: string, depth: number) {
  if (seenCats.has(cat)) return;
  seenCats.add(cat);
  let cont: string | undefined;
  do {
    const d = await api({ action: "query", list: "categorymembers", cmtitle: `Category:${cat}`, cmlimit: "500", cmtype: "file|subcat", ...(cont ? { cmcontinue: cont } : {}) });
    for (const m of d.query?.categorymembers ?? []) {
      if (m.ns === 6 && /\.(jpe?g|png|tiff?|gif)$/i.test(m.title)) files.add(m.title);
      else if (m.ns === 14 && depth > 0) await crawl(m.title.replace(/^Category:/, ""), depth - 1);
    }
    cont = d.continue?.cmcontinue;
  } while (cont);
}
for (const c of CATS) await crawl(c, 2);
console.error(`当時の絵の候補：${files.size} 枚（カテゴリ ${seenCats.size}）`);
const old = (await info([...files])).filter((x) => /public domain|^pd/i.test(x.license));
console.error(`パブリックドメイン：${old.length} 枚`);

// 寄港地の地名の一覧（本文の書き方・今の名前）。長い名前から先に当てる
type Stop = { id: number; name: string; asWritten: string; points: { name: string; modern: string; pid: string }[] };
const { stops }: { stops: Stop[] } = JSON.parse(readFileSync(new URL("data/stops.json", dir), "utf8"));
const norm = (s: string) => ` ${s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z]+/g, " ").trim()} `;
const STOP_WORDS = new Set(["rio", "bay", "port", "island", "islands", "river", "the", "cape", "mount", "beagle", "santa", "san"]);
const names = stops
  .flatMap((s) => s.points.flatMap((p) => [p.name, p.modern.split(",")[0], p.modern.split("(")[0]]).map((n) => ({ n: norm(n), id: s.id })))
  .filter((x) => x.n.trim().length >= 5 && !STOP_WORDS.has(x.n.trim()))
  .sort((a, b) => b.n.length - a.n.length);
const byStop = new Map<number, Img[]>();
let matched = 0;
for (const im of old) {
  const t = norm(`${im.file} ${im.title} ${im.desc}`);
  const hit = names.find((x) => t.includes(x.n));
  if (!hit) continue;
  matched++;
  byStop.set(hit.id, [...(byStop.get(hit.id) ?? []), im]);
}
console.error(`寄港地に割り当てた当時の絵：${matched} 枚・${byStop.size} 寄港地`);

// 1b. 絵のない寄港地：近く（30 km）にある、パブリックドメインで 1880 年より前の Commons の絵・写真
//     （検索の「|」は効かないので、印ごとに検索）。美術館にある場所と関係ない絵がまざるので、題名と説明から Claude に
//     「その場所の景色・街・人々を描いたものか」を分けさせる
type StopPos = Stop & { lat: number; lon: number };
const PD = ["PD-old-auto-expired", "PD-US-expired", "PD-old-70", "PD-Art"];
const yearOf = (x: Img) => Number(x.date.match(/\b(1[5-8]\d\d)\b/)?.[1] ?? 9999);
const cands = new Map<number, Img[]>();
for (const s of stops as StopPos[]) {
  if (byStop.get(s.id)?.length) continue;
  const titles = new Set<string>();
  for (const t of PD) {
    const d = await api({ action: "query", list: "search", srnamespace: "6", srlimit: "15", srsearch: `nearcoord:30km,${s.lat},${s.lon} filetype:bitmap hastemplate:"${t}"` });
    for (const x of d.query?.search ?? []) titles.add(x.title);
  }
  if (!titles.size) continue;
  const c = (await info([...titles])).filter((x) => /public domain|^pd/i.test(x.license) && yearOf(x) < 1880);
  if (c.length) cands.set(s.id, c.sort((a, b) => yearOf(a) - yearOf(b)).slice(0, 8));
}
const Kind = z.object({ items: z.array(z.object({ i: z.number().int(), place: z.boolean().describe("その寄港地（またはすぐ近く）の景色・街・建物・港・人々の暮らしを描いた（写した）ものなら true。肖像・宗教画・神話・美術館の所蔵品で場所と関係ないもの・地図以外の文書は false") })) });
let near = 0;
for (const [id, c] of cands) {
  const st = stops.find((x) => x.id === id)!;
  const r = await generateObject({
    label: "darwin-voyage-map/image-kind",
    system: "寄港地の近くにある古い絵・写真のファイルの題名と説明から、その場所を描いたものかを分ける係です。",
    prompt: JSON.stringify({ stop: `${st.name}（${st.asWritten}）`, files: c.map((x, i) => ({ i, title: x.title, desc: x.desc.slice(0, 160), date: x.date, artist: x.artist })) }),
    schema: Kind,
    maxTokens: 1500,
  });
  const keep = r.items.filter((it) => it.place && c[it.i]).map((it) => c[it.i]);
  if (keep.length) {
    byStop.set(id, keep.slice(0, 2));
    near++;
  }
}
console.error(`近くの古い絵・写真を足した寄港地：${near}（候補のあった寄港地 ${cands.size}）`);

// ---------- 2. 今の写真（Wikidata の P18） ----------
const geo: Record<string, { modern: { qid?: string } | null }> = JSON.parse(readFileSync(new URL("data/geo.json", dir), "utf8"));
const nowFiles = new Map<number, string>();
for (const s of stops) {
  const main = s.points.find((p) => p.modern === s.name) ?? s.points[0];
  const qid = geo[`${main.pid}|${main.name}`]?.modern?.qid;
  if (!qid) continue;
  const r = await fetch(`https://www.wikidata.org/w/api.php?action=wbgetclaims&format=json&property=P18&entity=${qid}`, { headers: { "User-Agent": UA } });
  const d = await r.json();
  const f = d.claims?.P18?.[0]?.mainsnak?.datavalue?.value;
  if (f) nowFiles.set(s.id, `File:${f}`);
  await sleep(200);
}
const nowInfo = new Map((await info([...new Set(nowFiles.values())])).map((x) => [x.file.replace(/_/g, " "), { ...x, kind: "now" as const }]));
const out: Record<number, { old: Img[]; now: Img | null }> = {};
for (const s of stops) {
  const f = nowFiles.get(s.id)?.replace(/_/g, " ");
  out[s.id] = { old: (byStop.get(s.id) ?? []).slice(0, 4), now: (f && nowInfo.get(f)) || null };
}
writeFileSync(new URL("data/images.json", dir), JSON.stringify(out, null, 1));
console.error(`今の写真：${Object.values(out).filter((x) => x.now).length} / ${stops.length} 寄港地`);
if (existsSync(new URL("data/images.json", dir))) console.error("data/images.json に保存");
