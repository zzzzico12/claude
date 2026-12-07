// Commons の昔の写真のうち、「その場所の街・建物を写した（描いた）もの」だけを残す（pnpm classify-photos）
//
// Commons の撮影地点は、肖像写真なら写真館、美術館の所蔵品なら美術館の位置になっていることがある。
// 題名・説明・作者を Claude に渡し、種類を分けさせる（構造化出力）。数字は扱わせない
// 結果は data/photo-kinds.json にキャッシュし、public/data/photos-commons.json に kind を付けて、place 以外を外す
import { generateObject } from "@advent/ai";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { z } from "zod";

const dir = new URL("../", import.meta.url);
type Photo = { id: number; title: string; desc: string; artist: string; year: number; kind?: string };
const path = new URL("public/data/photos-commons.json", dir);
const photos: Photo[] = JSON.parse(readFileSync(path, "utf8"));
const cachePath = new URL("data/photo-kinds.json", dir);
const kinds: Record<string, string> = existsSync(cachePath) ? JSON.parse(readFileSync(cachePath, "utf8")) : {};

const Schema = z.object({
  items: z.array(
    z.object({
      id: z.number().int(),
      kind: z
        .enum(["place", "portrait", "artwork", "object", "document", "other"])
        .describe("place＝通り・建物・広場・港・室内など、その場所を写した（描いた）もの。portrait＝人物の肖像。artwork＝その場所と関係のない絵・彫刻（美術館の所蔵品など）。object＝物。document＝文書・地図・紙面"),
    }),
  ),
});
const SYSTEM = `ニューヨーク・マンハッタンの昔の写真・絵のファイルの、題名・説明・作者から種類を分ける係です。
地図の上の撮影地点に、その場所の昔の姿として出してよいもの（通り・建物・広場・港・橋・建物の中など）だけを place にします。
人物の肖像写真（写真館で撮ったもの）、美術館の所蔵品で場所と関係のない絵や彫刻、物や文書は place にしません。`;

const todo = photos.filter((p) => !kinds[p.id]);
console.error(`分ける：${todo.length} 枚（済み ${photos.length - todo.length}）`);
for (let k = 0; k < todo.length; k += 50) {
  const batch = todo.slice(k, k + 50);
  const r = await generateObject({
    label: "old-map-walk/photo-kind",
    system: SYSTEM,
    prompt: JSON.stringify(batch.map((p) => ({ id: p.id, title: p.title, desc: p.desc.slice(0, 200), artist: p.artist, year: p.year }))),
    schema: Schema,
    maxTokens: 4000,
  });
  for (const it of r.items) if (batch.some((b) => b.id === it.id)) kinds[it.id] = it.kind;
  writeFileSync(cachePath, JSON.stringify(kinds));
}
const counts: Record<string, number> = {};
for (const p of photos) counts[kinds[p.id] ?? "?"] = (counts[kinds[p.id] ?? "?"] ?? 0) + 1;
const keep = photos.filter((p) => kinds[p.id] === "place").map((p) => ({ ...p, kind: "place" }));
writeFileSync(path, JSON.stringify(keep));
console.error(`種類：${JSON.stringify(counts)} → 残す ${keep.length} 枚`);
