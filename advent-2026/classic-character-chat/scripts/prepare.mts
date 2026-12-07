// 本文の準備：作品の本文を、章ごとの断片に分ける（pnpm prepare-data [--work=scarlet]）
//
// - scarlet：Gutenberg の『緋色の研究』（eBook #244）。PART・CHAPTER と章の題
// - alice：Gutenberg の『不思議の国のアリス』（eBook #11）。CHAPTER と章の題
// - botchan：青空文庫の『坊っちゃん』（図書カード 752、ルビつきテキスト）。「［＃５字下げ］一［＃「一」は中見出し］」の章。
//            ルビ《》・ルビの始まり｜・入力者の注［＃…］を除く。末尾の底本・入力者の情報は出典に書く
// - 本文がなければ 1 回だけ取る（Gutenberg・青空文庫の案内どおり、何度も取らない）。前後の案内文は除く
// - 段落をまとめて、英語は 120〜220 語、日本語は 250〜450 字くらいの断片にする（章をまたがない）→ server-data/<作品>/chunks.json
// - --vectors：断片を Voyage AI でベクトルにする → server-data/<作品>/vectors.json（無料の範囲なので数分かかる）
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { embed, toB64 } from "../lib/voyage.js";
import type { Chunk } from "../lib/search.js";

const args = Object.fromEntries(process.argv.slice(2).map((a) => a.replace(/^--/, "").split("=")));
const dir = new URL("../", import.meta.url);
const UA = "advent-2026/classic-character-chat (https://github.com/zzzzico12/claude)";
const ROMAN: Record<string, number> = { I: 1, II: 2, III: 3, IV: 4, V: 5, VI: 6, VII: 7, VIII: 8, IX: 9, X: 10, XI: 11, XII: 12 };
const KANJI: Record<string, number> = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10, 十一: 11 };

interface Chapter {
  part: number;
  chapter: number;
  title: string;
  paras: string[];
}

async function fetchOnce(file: string, url: string): Promise<void> {
  const p = new URL(`data/${file}`, dir);
  if (existsSync(p)) return;
  mkdirSync(new URL("data/", dir), { recursive: true });
  const res = await fetch(url, { headers: { "User-Agent": UA } });
  if (!res.ok) throw new Error(`${url} ${res.status}`);
  writeFileSync(p, Buffer.from(await res.arrayBuffer()));
}

/** Gutenberg：前後の案内を除き、PART・CHAPTER で章に分ける */
function gutenberg(raw: string): Chapter[] {
  raw = raw.replace(/\r\n/g, "\n");
  raw = raw.slice(raw.indexOf("\n", raw.indexOf("*** START OF")) + 1, raw.indexOf("*** END OF"));
  const lines = raw.split("\n");
  const out: Chapter[] = [];
  let part = 0;
  let cur: Chapter | null = null;
  let buf: string[] = [];
  const flush = () => {
    const p = buf.join(" ").replace(/\s+/g, " ").trim();
    if (p && cur) cur.paras.push(p);
    buf = [];
  };
  // 目次（CONTENTS）の CHAPTER 行を章と見まちがえないよう、本文の最初の CHAPTER I. 以降だけ（目次では行の頭に空白がある）
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i].trim();
    const pm = lines[i].match(/^PART (I|II)\.$/);
    const cm = lines[i].match(/^CHAPTER ([IVX]+)\.$/);
    if (pm) {
      flush();
      part = ROMAN[pm[1]];
      // 部の見出しのあとの副題（The Country of the Saints など）は、どの章にも入れない
      cur = null;
      continue;
    }
    if (cm) {
      flush();
      let t = "";
      let j = i + 1;
      while (j < lines.length && lines[j].trim()) t += " " + lines[j++].trim();
      cur = { part, chapter: ROMAN[cm[1]], title: t.trim().replace(/\.$/, ""), paras: [] };
      out.push(cur);
      i = j;
      continue;
    }
    if (!l) flush();
    else buf.push(l);
  }
  flush();
  return out.filter((c) => c.paras.length);
}

/** 青空文庫：ルビ・注を除き、中見出しで章に分ける。段落は全角空白で始まる行 */
function aozora(raw: string): Chapter[] {
  const body = raw.slice(0, raw.indexOf("\n底本："));
  const clean = (s: string) => s.replace(/《[^》]*》/g, "").replace(/｜/g, "").replace(/［＃[^］]*］/g, "");
  const out: Chapter[] = [];
  let cur: Chapter | null = null;
  for (const line of body.split(/\r?\n/)) {
    const m = line.match(/^［＃[^］]*］([一二三四五六七八九十]+)［＃「[^」]+」は中見出し］/);
    if (m) {
      cur = { part: 0, chapter: KANJI[m[1]], title: "", paras: [] };
      out.push(cur);
      continue;
    }
    if (!cur) continue;
    const t = clean(line).replace(/^[\s　]+/, "").trim();
    if (t) cur.paras.push(t);
  }
  return out;
}

const size = (s: string, lang: "en" | "ja") => (lang === "en" ? s.split(/\s+/).filter(Boolean).length : s.replace(/\s/g, "").length);

/** 章の段落を、断片にまとめる */
function toChunks(chs: Chapter[], lang: "en" | "ja"): Chunk[] {
  const [lo, hi, longPara, minLast] = lang === "en" ? [120, 220, 260, 40] : [250, 450, 550, 80];
  const out: Chunk[] = [];
  for (const ch of chs) {
    // 長すぎる段落は文で分ける
    const pieces: string[] = [];
    for (const p of ch.paras) {
      if (size(p, lang) <= longPara) {
        pieces.push(p);
        continue;
      }
      const sents = lang === "en" ? (p.match(/[^.!?]+[.!?]+["’”)]*\s*|.+$/g) ?? [p]) : (p.match(/[^。！？]+[。！？」]*|.+$/g) ?? [p]);
      let cur = "";
      for (const s of sents) {
        if (size(cur + s, lang) > hi - 20 && cur) {
          pieces.push(cur.trim());
          cur = "";
        }
        cur += s;
      }
      if (cur.trim()) pieces.push(cur.trim());
    }
    let cur: string[] = [];
    let n = 0;
    const emit = () => {
      if (!cur.length) return;
      n++;
      out.push({ id: `${ch.part}-${ch.chapter}-${String(n).padStart(2, "0")}`, part: ch.part, chapter: ch.chapter, title: ch.title, n, text: cur.join("\n") });
      cur = [];
    };
    const joined = () => size(cur.join(" "), lang);
    for (const p of pieces) {
      if (cur.length && joined() + size(p, lang) > hi) emit();
      cur.push(p);
      if (joined() >= lo) emit();
    }
    const last = out[out.length - 1];
    if (cur.length && joined() < minLast && last && last.chapter === ch.chapter && last.part === ch.part) {
      last.text += "\n" + cur.join("\n");
      cur = [];
    }
    emit();
  }
  return out;
}

const WORKS: Record<string, { lang: "en" | "ja"; get: () => Promise<Chapter[]> }> = {
  scarlet: {
    lang: "en",
    get: async () => {
      await fetchOnce("scarlet.txt", "https://www.gutenberg.org/cache/epub/244/pg244.txt");
      return gutenberg(readFileSync(new URL("data/scarlet.txt", dir), "utf8"));
    },
  },
  alice: {
    lang: "en",
    get: async () => {
      await fetchOnce("alice.txt", "https://www.gutenberg.org/cache/epub/11/pg11.txt");
      return gutenberg(readFileSync(new URL("data/alice.txt", dir), "utf8"));
    },
  },
  botchan: {
    lang: "ja",
    get: async () => {
      const txt = new URL("data/botchan/botchan.txt", dir);
      if (!existsSync(txt)) {
        mkdirSync(new URL("data/botchan/", dir), { recursive: true });
        await fetchOnce("botchan/752.zip", "https://www.aozora.gr.jp/cards/000148/files/752_ruby_2438.zip");
        execFileSync("unzip", ["-o", "-q", new URL("data/botchan/752.zip", dir).pathname, "-d", new URL("data/botchan/", dir).pathname]);
        // 青空文庫のテキストは Shift_JIS
        const sj = readFileSync(new URL("data/botchan/bocchan.txt", dir));
        writeFileSync(txt, new TextDecoder("shift_jis").decode(sj));
      }
      return aozora(readFileSync(txt, "utf8"));
    },
  },
};

for (const key of args.work ? [args.work] : Object.keys(WORKS)) {
  const w = WORKS[key];
  const chunks = toChunks(await w.get(), w.lang);
  const out = new URL(`server-data/${key}/`, dir);
  mkdirSync(out, { recursive: true });
  writeFileSync(new URL("chunks.json", out), JSON.stringify(chunks));
  const total = chunks.reduce((s, c) => s + size(c.text, w.lang), 0);
  console.log(`${key}：断片 ${chunks.length}（${total.toLocaleString()} ${w.lang === "en" ? "語" : "字"}、平均 ${Math.round(total / chunks.length)}）・章 ${new Set(chunks.map((c) => `${c.part}-${c.chapter}`)).size}`);
  if (process.argv.includes("--vectors")) {
    const vecs = await embed(
      chunks.map((c) => `${key} ${c.part ? `Part ${c.part}, ` : ""}Chapter ${c.chapter}${c.title ? ` (${c.title})` : ""}:\n${c.text}`),
      "document",
      { log: console.log },
    );
    writeFileSync(new URL("vectors.json", out), JSON.stringify(Object.fromEntries(chunks.map((c, i) => [c.id, toB64(vecs[i])]))));
    console.log(`  ベクトル ${vecs.length} → server-data/${key}/vectors.json`);
  }
}
