// ブラウザの中で BirdNET+ V3.0 を動かす（onnxruntime-web の wasm）。録音はサーバーに送らない
// モデルの入力：32 kHz・モノラルの音（float32）。出力：11,725種それぞれの確からしさ（0〜1）
import * as ort from "onnxruntime-web/wasm";
import mjsUrl from "onnxruntime-web/ort-wasm-simd-threaded.mjs?url";
import wasmUrl from "onnxruntime-web/ort-wasm-simd-threaded.wasm?url";

export const RATE = 32000;
/** 3秒ずつ区切って分類する（モデルを作ったときの長さ） */
export const SEG_S = 3;
/** 長すぎる録音は、はじめの2分だけ */
export const MAX_S = 120;

export type Label = [sci: string, en: string, ja: string, group: string];

// onnxruntime-web の wasm と、それを読む mjs は、Vite に任せて一緒に配る（public/ に置くと、開発中に mjs を読めなかった）
ort.env.wasm.wasmPaths = { wasm: wasmUrl, mjs: mjsUrl };
// 複数のスレッドはページの設定（cross-origin isolation）が要るので、1つで動かす
ort.env.wasm.numThreads = 1;

let session: Promise<ort.InferenceSession> | null = null;
let labels: Promise<Label[]> | null = null;

/** モデル（72MB）を読む。onProgress に読んだ割合（0〜1）を渡す。2回目からはブラウザに保存したものを使う */
export function loadModel(onProgress: (f: number) => void): Promise<ort.InferenceSession> {
  session ??= (async () => {
    const res = await fetch("/model/birdnet.onnx");
    if (!res.ok || !res.body) throw new Error(`モデルを読めませんでした（HTTP ${res.status}）`);
    const total = Number(res.headers.get("content-length")) || 72_317_224;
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
    return ort.InferenceSession.create(buf, { executionProviders: ["wasm"] });
  })().catch((err) => {
    session = null;
    throw err;
  });
  return session;
}

export function loadLabels(): Promise<Label[]> {
  labels ??= fetch("/model/labels.json").then((r) => r.json());
  return labels;
}

/** 音のファイル（mp3・wav・m4a・ogg など）を 32 kHz・モノラルにする（ブラウザの音の機能で読み、変換する） */
export async function decode(data: ArrayBuffer): Promise<Float32Array> {
  // 読むのも OfflineAudioContext で（AudioContext は、画面を押す前だと止まったままのことがある）
  const buf = await new OfflineAudioContext(1, 1, RATE).decodeAudioData(data);
  const seconds = Math.min(buf.duration, MAX_S);
  const off = new OfflineAudioContext(1, Math.ceil(seconds * RATE), RATE);
  const src = off.createBufferSource();
  src.buffer = buf;
  src.connect(off.destination);
  src.start();
  const out = await off.startRendering();
  return out.getChannelData(0);
}

export interface Segment {
  /** 区切りの始まり（秒） */
  start: number;
  /** その区切りで、いちばん確からしい種（番号）と確からしさ */
  top: number;
  score: number;
}

export interface Classified {
  /** 種ごとの確からしさ（区切りの中でいちばん高いもの） */
  scores: Float32Array;
  /** 種ごとに、確からしさが 0.25 以上だった区切りの始まり（秒） */
  heard: Map<number, number[]>;
  segments: Segment[];
  seconds: number;
}

/** 3秒ずつ分類する。onProgress に済んだ割合を渡す */
export async function classify(audio: Float32Array, s: ort.InferenceSession, onProgress: (f: number) => void): Promise<Classified> {
  const seg = RATE * SEG_S;
  const n = Math.max(1, Math.ceil(audio.length / seg));
  let scores: Float32Array | null = null;
  const heard = new Map<number, number[]>();
  const segments: Segment[] = [];
  for (let i = 0; i < n; i++) {
    // 最後の区切りが短いときは、足りない分を無音で埋める
    const x = new Float32Array(seg);
    x.set(audio.subarray(i * seg, Math.min(audio.length, (i + 1) * seg)));
    const out = await s.run({ [s.inputNames[0]]: new ort.Tensor("float32", x, [1, seg]) });
    const p = out[s.outputNames[0]].data as Float32Array;
    scores ??= new Float32Array(p.length);
    let top = 0;
    for (let k = 0; k < p.length; k++) {
      if (p[k] > scores[k]) scores[k] = p[k];
      if (p[k] > p[top]) top = k;
      if (p[k] >= 0.25) {
        const list = heard.get(k) ?? [];
        list.push(i * SEG_S);
        heard.set(k, list);
      }
    }
    segments.push({ start: i * SEG_S, top, score: p[top] });
    onProgress((i + 1) / n);
    // 画面が固まらないように、区切りごとに一息つく
    await new Promise((r) => setTimeout(r, 0));
  }
  return { scores: scores!, heard, segments, seconds: audio.length / RATE };
}
