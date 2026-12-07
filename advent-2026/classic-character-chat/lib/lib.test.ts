import { describe, expect, it } from "vitest";
import { findCharacter } from "./works.js";
import { Bm25, fuse, norm, quoteFound, tokens, type Chunk } from "./search.js";

const mk = (id: string, text: string, part = 1, chapter = 1): Chunk => ({ id, part, chapter, title: "T", n: 1, text });
const chunks = [
  mk("1-1-01", "In the year 1878 I took my degree of Doctor of Medicine of the University of London."),
  mk("1-1-02", "There I was struck on the shoulder by a Jezail bullet, which shattered the bone."),
  mk("1-3-01", "“Rache,” said he, “is the German for ‘revenge’; so don’t lose your time looking for Miss Rachel.”", 1, 3),
  mk("2-1-01", "In the central portion of the great North American Continent there lies an arid and repulsive desert.", 2, 1),
];

describe("検索", () => {
  it("言葉に分ける：小文字・よく出る言葉を除く・複数形をそろえる", () => {
    expect(tokens("The Bullets were in his Shoulders")).toEqual(["bullet", "shoulder"]);
  });
  it("BM25：言葉の一致する断片が上に来る", () => {
    const b = new Bm25(chunks);
    expect(chunks[b.search("shoulder bullet wound")[0][0]].id).toBe("1-1-02");
    expect(chunks[b.search("what does Rache mean revenge")[0][0]].id).toBe("1-3-01");
    expect(b.search("zebra")).toEqual([]);
  });
  it("順位をまとめる：何度も上位に出る断片が上", () => {
    expect(fuse([[1, 2, 3], [2, 1], [2]])[0]).toBe(2);
  });
});

describe("引用の照合", () => {
  it("引用符・空白・大文字小文字のちがいは同じとみる", () => {
    expect(quoteFound("\"Rache,\" said he, \"is the German for 'revenge'", chunks[2].text)).toBe(true);
    expect(norm("“A”  —  b")).toBe('"a" - b');
  });
  it("言葉を変えた引用は見つからない", () => {
    expect(quoteFound("I was shot in the shoulder by a Jezail bullet", chunks[1].text)).toBe(false);
  });
  it("「…」で省略した引用は、前後がそれぞれあればよい", () => {
    expect(quoteFound("There I was struck on the shoulder … which shattered the bone.", chunks[1].text)).toBe(true);
  });
  it("短すぎる引用（8 文字未満だけ）は根拠にしない", () => {
    expect(quoteFound("bone", chunks[1].text)).toBe(false);
  });
});

describe("人物", () => {
  it("スタンフォードは第 1 部 第 1 章だけを知っている", () => {
    const st = findCharacter("stamford")!.ch;
    expect(chunks.filter(st.knows).map((c) => c.id)).toEqual(["1-1-01", "1-1-02"]);
    const ho = findCharacter("holmes")!.ch;
    expect(chunks.filter(ho.knows)).toHaveLength(4);
  });
});

describe("日本語の作品", () => {
  const ja = [
    mk("0-1-01", "親譲りの無鉄砲で小供の時から損ばかりしている。小学校に居る時分学校の二階から飛び降りて一週間ほど腰を抜かした事がある。"),
    mk("0-2-01", "ぶうと云って汽船がとまると、艀が岸を離れて、漕ぎ寄せて来た。", 0, 2),
    mk("0-3-01", "天麩羅蕎麦を四杯平らげた。翌日学校へ行って黒板を見ると天麩羅先生と書いてあった。", 0, 3),
  ];
  it("2 文字ずつに分ける（ひらがなだけの 2 文字は除く）", () => {
    expect(tokens("天麩羅蕎麦を食べた", "ja")).toEqual(["天麩", "麩羅", "羅蕎", "蕎麦", "麦を", "を食", "食べ"]);
  });
  it("BM25：日本語の検索語で探せる", () => {
    const b = new Bm25(ja, "ja");
    expect(ja[b.search("天麩羅 蕎麦 黒板")[0][0]].id).toBe("0-3-01");
    expect(ja[b.search("二階から飛び降りた")[0][0]].id).toBe("0-1-01");
  });
  it("引用の照合：かぎかっこ・空白のちがいは同じとみる。言葉を変えた引用は見つからない", () => {
    expect(quoteFound("「天麩羅蕎麦を四杯平らげた。」", ja[2].text)).toBe(true);
    expect(quoteFound("天ぷらそばを四杯たべた", ja[2].text)).toBe(false);
  });
  it("清は第 1 章と手紙・最後の場面だけ、山嵐は第 2 章から", () => {
    const kiyo = findCharacter("kiyo")!;
    expect(kiyo.work.key).toBe("botchan");
    expect(ja.filter(kiyo.ch.knows).map((c) => c.id)).toEqual(["0-1-01"]);
    expect(ja.filter(findCharacter("yamaarashi")!.ch.knows).map((c) => c.id)).toEqual(["0-2-01", "0-3-01"]);
  });
});

