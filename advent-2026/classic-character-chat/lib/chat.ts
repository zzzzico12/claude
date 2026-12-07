// 登場人物として答える（RAG）。サーバー（api/chat.ts）と評価（scripts/eval.mts）で同じものを使う
//
// 1. 探す言葉：Claude が質問を、本文の言葉での検索語・言いかえ（2〜4 個）に直す（英語の作品なら英語に。会話の流れも見る）
// 2. 探す：それぞれを BM25 で探し、ベクトル（Voyage）が使えれば質問のベクトルでも探して、順位をまとめる。その人物が知っている範囲の断片だけ
// 3. 答える：上位の断片だけを渡し、登場人物として日本語で答えさせる（構造化出力）。本に書かれていなければ「わからない」
// 4. 照合：引用が、渡した断片の中にそのままあるかをコードで確かめる
import { generateObject, generateText } from "@advent/ai";
import { readFileSync } from "node:fs";
import { z } from "zod";
import { Bm25, fuse, quoteFound, type Chunk } from "./search.js";
import type { Character, Work } from "./works.js";

interface Loaded {
  chunks: Chunk[];
  bm25: Bm25;
  vectors: Map<string, Int8Array> | null;
}
const cache = new Map<string, Loaded>();
/** 作品の断片とベクトル（server-data/<作品>/） */
export function load(work: Work): Loaded {
  const hit = cache.get(work.key);
  if (hit) return hit;
  const dir = new URL(`../server-data/${work.key}/`, import.meta.url);
  const chunks: Chunk[] = JSON.parse(readFileSync(new URL("chunks.json", dir), "utf8"));
  let vectors: Map<string, Int8Array> | null = null;
  try {
    const raw: Record<string, string> = JSON.parse(readFileSync(new URL("vectors.json", dir), "utf8"));
    vectors = new Map(
      Object.entries(raw).map(([k, b]) => {
        const buf = Buffer.from(b, "base64");
        return [k, new Int8Array(buf.buffer, buf.byteOffset, buf.byteLength)];
      }),
    );
  } catch {
    /* ベクトルなし：BM25 だけ */
  }
  const l = { chunks, bm25: new Bm25(chunks, work.lang), vectors };
  cache.set(work.key, l);
  return l;
}

export interface Turn {
  q: string;
  a: string;
}

const QuerySchema = z.object({
  queries: z.array(z.string()).describe("本文を探すための検索語・言いかえ。2〜4 個。本文の言葉（英語の作品なら英語）で。人名・地名・物の名前は原文の書き方で"),
});

const AnswerSchema = z.object({
  known: z.boolean().describe("渡した本文の断片の中に、答えの根拠があれば true。なければ false"),
  answer: z.string().describe("登場人物として、日本語で 2〜5 文の答え"),
  citations: z
    .array(
      z.object({
        id: z.string().describe("根拠の断片の番号（例：1-2-03）"),
        quote: z.string().describe("その断片から、根拠になる文をそのまま写す（1〜2 文。言葉を変えない）"),
        ja: z.string().describe("quote の日本語訳（英語の作品のとき）。日本語の作品では空にする"),
      }),
    )
    .describe("根拠。known が true なら 1〜3 個。false なら空"),
});

export type Citation = z.infer<typeof AnswerSchema>["citations"][number] & {
  /** 引用が、その断片の中にそのままあったか（コードで照合） */
  found: boolean;
  /** 第何部・第何章 */
  where: string;
};
export type Answer = Omit<z.infer<typeof AnswerSchema>, "citations"> & {
  citations: Citation[];
  /** 探して渡した断片 */
  retrieved: string[];
  queries: string[];
};

const bookName = (w: Work) => `${w.authorJa}『${w.titleJa}』（${w.lang === "en" ? `${w.title}、英語の原文` : "日本語の原文"}、${w.year}）`;

function querySystem(w: Work): string {
  return w.lang === "en"
    ? `あなたは、${bookName(w)}を検索する係です。
日本語の質問を、英語の本文を言葉の一致で探すための、英語の検索語・言いかえ（2〜4 個）に直してください。
- 人名・地名・物の名前は原文の綴りで（${w.names} など）
- 1 つは質問をそのまま英語にしたもの、ほかは答えが書かれていそうな文に出てきそうな言葉
- 会話の流れ（前の質問）で「それ」「あの人」などが指すものは、具体的な名前に直す`
    : `あなたは、${bookName(w)}を検索する係です。
質問を、日本語の本文（明治の文章。旧い漢字・送りがなを含む）を言葉の一致で探すための、検索語・言いかえ（2〜4 個）に直してください。
- 人名・あだ名・物の名前は本文の書き方で（${w.names} など）
- 1 つは質問の要点、ほかは答えが書かれていそうな文に出てきそうな言葉（本文で使われていそうな漢字の言葉）
- 会話の流れ（前の質問）で「それ」「あの人」などが指すものは、具体的な名前に直す`;
}

function system(w: Work, ch: Character): string {
  const quoteRule =
    w.lang === "en"
      ? "quote は断片から英語の文をそのまま写す（言葉を変えない、要約しない）。ja はその日本語訳"
      : "quote は断片から日本語の文をそのまま写す（言葉・送りがな・漢字を変えない、要約しない）。ja は空にする";
  return `あなたは、${bookName(w)}の登場人物「${ch.name}」です。${ch.role}。
話し方：${ch.voice}。

いちばん大事な決まり：
- 答えの根拠は、ユーザーの発言のあとに渡す「本文の断片」だけ。断片に書かれていないことは、たとえ知っていそうでも言わない
- この作品のほかの続き・ほかの作品、映画・ドラマ・解説書のことは知らないものとする。時点はこの物語が終わったところ
- あなたが知っているのは：${ch.knowsNote}
- 断片に答えがなければ known を false にし、人物らしく「それは知らない／本には書かれていない」と言う（作り話をしない。推測もしない）。そのとき citations は空
- 断片に答えがあれば known を true にし、答えの根拠を citations に 1〜3 個。${quoteRule}
- answer は日本語で 2〜5 文。人物になりきって、一人称で話す。断片の番号や「断片」という言葉は answer に書かない
- 質問が物語と関係ない（今日の天気、プログラミングなど）ときも、人物のまま、知らないと答える（known は false）`;
}

/** くらべる相手：よくある「役になりきるだけ」のチャット（本文も、根拠の決まりもない） */
function plainSystem(w: Work, ch: Character): string {
  return `あなたは、${bookName(w)}の登場人物「${ch.name}」です。${ch.role}。
話し方：${ch.voice}。
人物になりきって、日本語で 2〜5 文で答えてください。`;
}

export interface ChatOptions {
  /** ベクトルを使うか（評価でくらべる）。既定：使えるなら使う */
  useVectors?: boolean;
  /** 質問のベクトルを作る（なければベクトルは使わない） */
  embedQuery?: (q: string) => Promise<Int8Array | null>;
  /** 何個の断片を渡すか */
  k?: number;
  /** 本文も根拠の決まりも渡さない、役になりきるだけのチャット（評価のくらべる相手） */
  noBook?: boolean;
  model?: string;
}

const cosine = (a: Int8Array, b: Int8Array) => {
  let d = 0,
    na = 0,
    nb = 0;
  for (let i = 0; i < a.length; i++) {
    d += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return na && nb ? d / Math.sqrt(na * nb) : 0;
};

/** 探す：検索語（と質問のベクトル）で、その人物が知っている範囲の断片を、点数の高い順に */
export async function retrieve(w: Work, ch: Character, question: string, history: Turn[], o: ChatOptions = {}): Promise<{ ids: number[]; queries: string[] }> {
  const { chunks, bm25, vectors } = load(w);
  const hist = history
    .slice(-3)
    .map((t) => `前の質問：${t.q}`)
    .join("\n");
  const { queries } = await generateObject({
    label: "classic-character-chat/queries",
    system: querySystem(w),
    prompt: `${hist ? hist + "\n" : ""}質問：${question}`,
    schema: QuerySchema,
    maxTokens: 400,
    model: o.model,
  });
  const allowed = new Set(chunks.map((c, i) => (ch.knows(c) ? i : -1)).filter((i) => i >= 0));
  const lists = queries.slice(0, 4).map((q) =>
    bm25
      .search(q, 60)
      .map(([i]) => i)
      .filter((i) => allowed.has(i)),
  );
  if (o.useVectors !== false && vectors && o.embedQuery) {
    const qv = await o.embedQuery(question).catch(() => null);
    if (qv) {
      const scored = chunks.map((c, i) => [i, allowed.has(i) ? cosine(qv, vectors.get(c.id)!) : -2] as const).sort((a, b) => b[1] - a[1]);
      // ベクトルの順位は 2 回分の重みで入れる（BM25 の検索語は 2〜4 個あるので）
      const vl = scored
        .filter(([, s]) => s > -2)
        .slice(0, 40)
        .map(([i]) => i);
      lists.push(vl, vl);
    }
  }
  return { ids: fuse(lists).slice(0, o.k ?? 8), queries };
}

export async function chat(w: Work, ch: Character, question: string, history: Turn[] = [], o: ChatOptions = {}): Promise<Answer> {
  const { chunks } = load(w);
  if (o.noBook) {
    // くらべる相手：決まった形（構造化出力）も使わず、ふつうの文章で答えさせる（形の説明の「根拠」「断片」という言葉に引っぱられないように）
    const text = await generateText({
      label: "classic-character-chat/plain",
      system: plainSystem(w, ch),
      history: history.slice(-4).flatMap((t) => [
        { role: "user" as const, content: t.q },
        { role: "assistant" as const, content: t.a },
      ]),
      prompt: question,
      maxTokens: 2000,
      model: o.model,
    });
    return { known: true, answer: text.trim(), citations: [], retrieved: [], queries: [] };
  }
  const { ids, queries } = o.noBook ? { ids: [] as number[], queries: [] as string[] } : await retrieve(w, ch, question, history, o);
  // 本文の順に並べて渡す
  const given = ids.map((i) => chunks[i]).sort((a, b) => (a.id < b.id ? -1 : 1));
  const excerpt = given.map((c) => `[${c.id}] ${w.where(c)}\n${c.text}`).join("\n\n");
  const prompt = o.noBook ? `質問：${question}` : `本文の断片（${w.lang === "en" ? "英語の原文" : "原文"}）：\n\n${excerpt}\n\n---\n質問：${question}`;
  const res = await generateObject({
    label: "classic-character-chat/answer",
    system: o.noBook ? plainSystem(w, ch) : system(w, ch),
    history: history.slice(-4).flatMap((t) => [
      { role: "user" as const, content: t.q },
      { role: "assistant" as const, content: t.a },
    ]),
    prompt,
    schema: AnswerSchema,
    maxTokens: 1500,
    model: o.model,
  });
  const byId = new Map(given.map((c) => [c.id, c]));
  const citations = res.citations.map((c) => {
    const chunk = byId.get(c.id) ?? given.find((g) => quoteFound(c.quote, g.text));
    return { ...c, ja: w.lang === "ja" ? "" : c.ja, id: chunk?.id ?? c.id, found: !!chunk && quoteFound(c.quote, chunk.text), where: chunk ? w.where(chunk) : "" };
  });
  return { ...res, citations, retrieved: given.map((c) => c.id), queries };
}
