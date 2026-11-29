// 押したところの解説（AI）。押したところのまわりを切り出した画像と、美術館のデータ（題名・作者・年・技法・説明）を Claude に見せる
// 歴史や背景は、美術館のデータにあることだけを使わせる。画像から見て分かること（何が描かれているか、色、形）は書いてよい。数字は照合する
import { checkNumbers, extractNumbers, generateText } from "@advent/ai";
import paintings from "../public/paintings/paintings.json" with { type: "json" };

export interface PaintingMeta {
  id: string;
  ja: string;
  artistJa: string;
  title: string;
  artist: string;
  date: string;
  medium: string;
  place: string;
  description: string;
  museum: string;
}

export const PAINTINGS = paintings as unknown as PaintingMeta[];
export const findPainting = (id: unknown) => PAINTINGS.find((p) => p.id === id);

const SYSTEM = `あなたは美術館の案内役です。来館者が名画の一部を押したので、その部分を見ながら、やさしく解説します。
- 画像は、押したところのまわりを切り出したもの。押した点は point（画像の左から何%・上から何%）のあたり。そこに描かれているものを中心に話す
- 画像から見て分かること（何が・どんな色や形で描かれているか、絵の中での役割）は書いてよい
- 作品の歴史・背景・作者のことは、facts（美術館のデータ）にあることだけを使う。facts にないことは書かない。自信がないことは「〜のように見えます」と言う
- 数字（年など）は facts にあるものだけを使う
- 3〜4文。やさしい日本語で。見出しは書かない`;

export async function explain(p: PaintingMeta, point: { x: number; y: number; px: number; py: number }, imageBase64: string): Promise<{ text: string; unmatched: string[] }> {
  const facts = {
    titleJa: p.ja,
    title: p.title,
    artistJa: p.artistJa,
    artist: p.artist,
    date: p.date,
    medium: p.medium,
    place: p.place,
    museumDescription: p.description,
    museum: p.museum,
    // 絵全体の中で押したところ（左から・上から、%）
    whereInPainting: { leftPercent: Math.round(point.x * 100), topPercent: Math.round(point.y * 100) },
  };
  const text = await generateText({
    label: "walk-into-painting/explain",
    system: SYSTEM,
    prompt: [
      { type: "image", source: { type: "base64", media_type: "image/jpeg", data: imageBase64 } },
      { type: "text", text: `point: 左から ${point.px}%・上から ${point.py}%\nfacts:\n${JSON.stringify(facts, null, 1)}` },
    ],
    maxTokens: 700,
  });
  // 年も facts と照合する（年を作り話にしやすいので）。10 以下の整数（「2人」など）は数えない
  const allowed = extractNumbers(JSON.stringify(facts)).map((n) => n.value);
  const unmatched = checkNumbers(text, allowed, { relTol: 0.01, ignore: (n) => Number.isInteger(n.value) && Math.abs(n.value) <= 10 }).unmatched.map((n) => n.raw);
  return { text, unmatched };
}
