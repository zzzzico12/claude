// アップロードした絵を、ブラウザの中でベクトルにする（画像はサーバーに送らない）
// モデルは scripts/embed.py と同じ CLIP・DINOv2 の、int8 に軽くした版（Xenova の ONNX。CLIP 89MB・DINOv2 25MB）。
// 元の版とのずれは scripts/eval_upload.py で確かめた（eval/RESULTS.md）
// 下ごしらえも embed.py と同じ：長い辺 400px に縮めてから、224×224 に縮め（縦横の比は少しゆがむ）、色をモデルごとに正規化する
import * as ort from "onnxruntime-web/wasm";
import { toInt8, type ModelName } from "../lib/search.js";

const ORT_VERSION = "1.31.1"; // package.json の onnxruntime-web と同じにする
ort.env.wasm.wasmPaths = `https://cdn.jsdelivr.net/npm/onnxruntime-web@${ORT_VERSION}/dist/`;
ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 1) : 1;

const SIZE = 224;
const MODELS: Record<ModelName, { url: string; mb: number; mean: number[]; std: number[]; output: string }> = {
  clip: {
    url: "https://huggingface.co/Xenova/clip-vit-base-patch32/resolve/6b7c523703ae26e39be4b03774966f8571c7f523/onnx/vision_model_quantized.onnx",
    mb: 89,
    mean: [0.48145466, 0.4578275, 0.40821073],
    std: [0.26862954, 0.26130258, 0.27577711],
    output: "image_embeds",
  },
  dino: {
    url: "https://huggingface.co/Xenova/dinov2-small/resolve/c2bb04a51fab207c420665f1946016107bffc701/onnx/model_quantized.onnx",
    mb: 25,
    mean: [0.485, 0.456, 0.406],
    std: [0.229, 0.224, 0.225],
    output: "last_hidden_state", // [1, 1+パッチ, 384] の最初（CLS）
  },
};
export const modelMB = (m: ModelName) => MODELS[m].mb;

/** モデルのファイルを取る。一度取ったものはブラウザの Cache Storage に残し、次からは取りに行かない */
async function modelBytes(m: ModelName, onProgress: (ratio: number) => void): Promise<Uint8Array> {
  const url = MODELS[m].url;
  let cache: Cache | null = null;
  try {
    cache = await caches.open("similar-artwork-search-models-v1");
    const hit = await cache.match(url);
    if (hit) return new Uint8Array(await hit.arrayBuffer());
  } catch {
    cache = null; // プライベートウィンドウなどで使えないときは、毎回取る
  }
  const res = await fetch(url);
  if (!res.ok || !res.body) throw new Error(`画像の AI のモデルを読み込めませんでした（HTTP ${res.status}）`);
  const total = Number(res.headers.get("content-length")) || MODELS[m].mb * 1e6;
  const reader = res.body.getReader();
  const parts: Uint8Array[] = [];
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    got += value.length;
    onProgress(Math.min(1, got / total));
  }
  const buf = new Uint8Array(got);
  let o = 0;
  for (const p of parts) {
    buf.set(p, o);
    o += p.length;
  }
  try {
    await cache?.put(url, new Response(buf, { headers: { "Content-Type": "application/octet-stream" } }));
  } catch {
    // 容量が足りないときなど。残せなくても動く
  }
  return buf;
}

const sessions: Partial<Record<ModelName, Promise<ort.InferenceSession>>> = {};
function session(m: ModelName, onProgress: (ratio: number) => void): Promise<ort.InferenceSession> {
  sessions[m] ??= modelBytes(m, onProgress).then((b) => ort.InferenceSession.create(b, { executionProviders: ["wasm"] }));
  sessions[m]!.catch(() => delete sessions[m]); // 失敗したら、次は取り直す
  return sessions[m]!;
}

/** 長い辺を max px にした canvas（画質の高い縮小を2段階で） */
export function shrink(src: CanvasImageSource & { width: number; height: number }, max: number): HTMLCanvasElement {
  const s = Math.min(1, max / Math.max(src.width, src.height));
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(src.width * s));
  c.height = Math.max(1, Math.round(src.height * s));
  const g = c.getContext("2d")!;
  g.imageSmoothingQuality = "high";
  g.fillStyle = "#fff"; // 透明な PNG は白い紙の上に描いたことにする
  g.fillRect(0, 0, c.width, c.height);
  g.drawImage(src, 0, 0, c.width, c.height);
  return c;
}

/** 絵（長い辺 400px の canvas）を、モデル m のベクトル（長さ1を 127 倍した int8）にする */
export async function embedCanvas(canvas: HTMLCanvasElement, m: ModelName, onProgress: (ratio: number) => void): Promise<Int8Array> {
  const sess = await session(m, onProgress);
  const c = document.createElement("canvas");
  c.width = c.height = SIZE;
  const g = c.getContext("2d", { willReadFrequently: true })!;
  g.imageSmoothingQuality = "high";
  g.drawImage(canvas, 0, 0, SIZE, SIZE);
  const px = g.getImageData(0, 0, SIZE, SIZE).data;
  const { mean, std, output } = MODELS[m];
  const x = new Float32Array(3 * SIZE * SIZE);
  for (let i = 0; i < SIZE * SIZE; i++) for (let ch = 0; ch < 3; ch++) x[ch * SIZE * SIZE + i] = (px[i * 4 + ch] / 255 - mean[ch]) / std[ch];
  const input = new ort.Tensor("float32", x, [1, 3, SIZE, SIZE]);
  const out = await sess.run({ [sess.inputNames[0]]: input });
  const y = (out[output] ?? out[sess.outputNames[0]]) as ort.Tensor;
  const dim = y.dims[y.dims.length - 1];
  return toInt8((y.data as Float32Array).subarray(0, dim)); // 3次元なら最初のトークン（CLS）
}
