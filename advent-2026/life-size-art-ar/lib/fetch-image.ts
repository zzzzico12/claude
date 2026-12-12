// 美術館・Wikimedia Commons の画像を取る（許可した配信元だけ）。/api/image と /api/glb で使う
import { HttpError } from "./http.js";

const UA = "advent-2026/life-size-art-ar (https://github.com/zzzzico12/claude)";
export const ALLOW = ["www.artic.edu", "images.metmuseum.org", "openaccess-cdn.clevelandart.org", "iiif.micr.io", "commons.wikimedia.org", "upload.wikimedia.org", "thumb.wikimedia.org"];
const MAX = 15 * 1024 * 1024;

export async function fetchImage(raw: string): Promise<{ bytes: ArrayBuffer; type: string }> {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new HttpError(400, "u に画像の URL を入れてください");
  }
  if (u.protocol !== "https:" || !ALLOW.includes(u.hostname)) throw new HttpError(400, "この配信元の画像は中継しません");
  // シカゴ美術館は AIC-User-Agent がないと断られる
  const res = await fetch(u, { headers: { "User-Agent": UA, "AIC-User-Agent": UA }, redirect: "follow" });
  // 転送先も許可した配信元か（Commons の Special:FilePath は upload.wikimedia.org へ転送する）
  if (!ALLOW.includes(new URL(res.url).hostname)) throw new HttpError(400, "この配信元の画像は中継しません");
  if (!res.ok) throw new HttpError(502, `画像を取れませんでした（${res.status}）`);
  const type = res.headers.get("content-type") ?? "";
  if (!type.startsWith("image/")) throw new HttpError(502, "画像ではありませんでした");
  const bytes = await res.arrayBuffer();
  if (bytes.byteLength > MAX) throw new HttpError(502, "画像が大きすぎます");
  return { bytes, type };
}
