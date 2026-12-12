// 絵の 3D モデル（実寸）。画面と評価・テストで同じものを使う
//
// - 単位はメートル（glTF の決まり）。高さ・幅は作品の寸法（cm）÷ 100。厚さはキャンバスの木枠くらい（2 cm）
// - 表（+Z の面）に絵を貼り、縁と裏は生成りの色。model-viewer の「壁に掛ける」は、モデルの裏（−Z）を壁に付ける
// - 絵の画像は長い辺 2048 画素までに縮めて JPEG にする（AR のアプリで重くならないように）
import * as THREE from "three";

import { DEPTH_M } from "./glb.js";
export { DEPTH_M };
export const MAX_TEX = 2048;

export function paintingMesh(widthCm: number, heightCm: number, texture: THREE.Texture | null): THREE.Mesh {
  const w = widthCm / 100,
    h = heightCm / 100;
  const geo = new THREE.BoxGeometry(w, h, DEPTH_M);
  // 壁に付く面（裏）が z = 0 になるように、少し前に出す
  geo.translate(0, 0, DEPTH_M / 2);
  const edge = new THREE.MeshStandardMaterial({ color: 0xe9e2d0, roughness: 0.9, metalness: 0 });
  const front = texture ? new THREE.MeshStandardMaterial({ map: texture, roughness: 0.85, metalness: 0 }) : edge;
  // BoxGeometry の面の順：+x, −x, +y, −y, +z（表）, −z（裏）
  const mesh = new THREE.Mesh(geo, [edge, edge, edge, edge, front, edge]);
  mesh.name = "painting";
  return mesh;
}

/** 画像を長い辺 MAX_TEX 画素までに縮めた canvas */
export function fitCanvas(img: CanvasImageSource & { width: number; height: number }): HTMLCanvasElement {
  const s = Math.min(1, MAX_TEX / Math.max(img.width, img.height));
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(img.width * s));
  c.height = Math.max(1, Math.round(img.height * s));
  c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height);
  return c;
}

/** 絵の GLB（バイナリ）を作る（ブラウザで） */
export async function paintingGlb(widthCm: number, heightCm: number, img: (CanvasImageSource & { width: number; height: number }) | null): Promise<ArrayBuffer> {
  const { GLTFExporter } = await import("three/examples/jsm/exporters/GLTFExporter.js");
  let tex: THREE.Texture | null = null;
  if (img) {
    tex = new THREE.CanvasTexture(fitCanvas(img));
    tex.colorSpace = THREE.SRGBColorSpace;
  }
  const scene = new THREE.Scene();
  scene.add(paintingMesh(widthCm, heightCm, tex));
  const out = await new GLTFExporter().parseAsync(scene, { binary: true, maxTextureSize: MAX_TEX });
  return out as ArrayBuffer;
}

/** GLB の中の、絵の頂点の範囲（m）。評価で「書き出したモデルの大きさ」を確かめる */
export function glbExtent(glb: ArrayBuffer): { x: number; y: number; z: number } {
  const dv = new DataView(glb);
  const jsonLen = dv.getUint32(12, true);
  const json = JSON.parse(new TextDecoder().decode(new Uint8Array(glb, 20, jsonLen)));
  const pos = json.accessors[json.meshes[0].primitives[0].attributes.POSITION];
  return { x: pos.max[0] - pos.min[0], y: pos.max[1] - pos.min[1], z: pos.max[2] - pos.min[2] };
}
