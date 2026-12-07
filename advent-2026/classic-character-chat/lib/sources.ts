import type { Source } from "@advent/attribution";

// 出典は画面と README に出す（利用条件は 2026-12-06 に確認）
export const sources: Source[] = [
  {
    name: "A Study in Scarlet（緋色の研究、Arthur Conan Doyle、1887）の本文",
    provider: "Project Gutenberg（eBook #244）",
    url: "https://www.gutenberg.org/ebooks/244",
    license: "パブリックドメイン（作者は 1930 年没。日本でも保護期間が切れている）",
    licenseUrl: "https://www.gutenberg.org/policy/permission.html",
    retrievedAt: "2026-12-06",
    note: "前後の Gutenberg の案内を除いた本文だけを使う。日本語訳は AI（原文が正）",
  },
  {
    name: "Alice's Adventures in Wonderland（不思議の国のアリス、Lewis Carroll、1865）の本文",
    provider: "Project Gutenberg（eBook #11）",
    url: "https://www.gutenberg.org/ebooks/11",
    license: "パブリックドメイン（作者は 1898 年没）",
    licenseUrl: "https://www.gutenberg.org/policy/permission.html",
    retrievedAt: "2026-12-06",
    note: "前後の Gutenberg の案内を除いた本文だけを使う。日本語訳は AI（原文が正）",
  },
  {
    name: "坊っちゃん（夏目漱石、1906）の本文",
    provider: "青空文庫（図書カード 752。入力：真先芳秋、校正：柳沢成雄。底本：「ちくま日本文学全集　夏目漱石」筑摩書房）",
    url: "https://www.aozora.gr.jp/cards/000148/card752.html",
    license: "パブリックドメイン（作者は 1916 年没）。青空文庫の収録ファイルの取り扱い規準に沿って使う",
    licenseUrl: "https://www.aozora.gr.jp/guide/kijyunn.html",
    retrievedAt: "2026-12-06",
    note: "ルビ・入力者の注は除いて使う",
  },
  {
    name: "登場人物（P674）の日本語の名前（緋色の研究・不思議の国のアリス）",
    provider: "Wikidata",
    url: "https://www.wikidata.org/wiki/Q223131",
    license: "CC0",
    licenseUrl: "https://creativecommons.org/publicdomain/zero/1.0/",
    retrievedAt: "2026-12-06",
  },
];
