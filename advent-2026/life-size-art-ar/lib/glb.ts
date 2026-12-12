// 絵の GLB をサーバーで作る（three.js も画像の読み直しも使わない。画像の JPEG・PNG をそのまま埋め込む）
//
// Android の AR は Scene Viewer（ARCore の AR）を使う。Scene Viewer はネット上の URL のモデルしか開けないので、
// ブラウザで作った GLB（blob:）は渡せない。そこで /api/glb がこれで作って返す。形は lib/painting.ts の paintingMesh と同じ：
// - 単位はメートル。幅・高さは作品の寸法（cm）÷ 100、厚さ 2 cm
// - 裏（壁に付く面）が z = 0、表（+Z）に絵、縁と裏は生成りの色
// 厚さ（キャンバスの木枠くらい）。lib/painting.ts もこれを使う（three.js をサーバーに持ちこまないよう、ここに置く）
export const DEPTH_M = 0.02;

export interface Img {
  bytes: Uint8Array;
  mime: "image/jpeg" | "image/png";
}

const EDGE = [0xe9 / 255, 0xe2 / 255, 0xd0 / 255];
// 色は sRGB → glTF の baseColorFactor は線形
const lin = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);

/** 面ごとの頂点（位置・法線・UV）。表は UV つき、ほかは色だけ */
function faces(w: number, h: number, d: number) {
  const x0 = -w / 2,
    x1 = w / 2,
    y0 = -h / 2,
    y1 = h / 2,
    z0 = 0,
    z1 = d;
  // 各面：4 頂点（反時計回りで外向き）と法線
  const quad = (p: number[][], n: number[]) => ({ p, n });
  return {
    front: quad(
      [
        [x0, y1, z1],
        [x0, y0, z1],
        [x1, y0, z1],
        [x1, y1, z1],
      ],
      [0, 0, 1],
    ),
    others: [
      quad([[x1, y1, z0], [x1, y0, z0], [x0, y0, z0], [x0, y1, z0]], [0, 0, -1]), // 裏
      quad([[x1, y1, z1], [x1, y0, z1], [x1, y0, z0], [x1, y1, z0]], [1, 0, 0]), // 右
      quad([[x0, y1, z0], [x0, y0, z0], [x0, y0, z1], [x0, y1, z1]], [-1, 0, 0]), // 左
      quad([[x0, y1, z0], [x0, y1, z1], [x1, y1, z1], [x1, y1, z0]], [0, 1, 0]), // 上
      quad([[x0, y0, z1], [x0, y0, z0], [x1, y0, z0], [x1, y0, z1]], [0, -1, 0]), // 下
    ],
  };
}

const pad4 = (n: number) => (n + 3) & ~3;

export function buildPaintingGlb(widthCm: number, heightCm: number, img: Img | null): Uint8Array {
  const w = widthCm / 100,
    h = heightCm / 100,
    d = DEPTH_M;
  const { front, others } = faces(w, h, d);

  // 表：位置 4・法線 4・UV 4・添字 6
  const fPos = new Float32Array(front.p.flat());
  const fNor = new Float32Array([...front.n, ...front.n, ...front.n, ...front.n]);
  const fUv = new Float32Array([0, 0, 0, 1, 1, 1, 1, 0]); // glTF の UV は左上が (0, 0)
  const fIdx = new Uint16Array([0, 1, 2, 0, 2, 3]);
  // 縁と裏：5 面 × 4 頂点
  const oPos = new Float32Array(others.flatMap((q) => q.p.flat()));
  const oNor = new Float32Array(others.flatMap((q) => [...q.n, ...q.n, ...q.n, ...q.n]));
  const oIdx = new Uint16Array(others.flatMap((_, i) => [0, 1, 2, 0, 2, 3].map((k) => k + i * 4)));

  // バイナリの中身を並べる（4 バイトずつそろえる）
  const parts: Uint8Array[] = [];
  const views: { buffer: number; byteOffset: number; byteLength: number; target?: number }[] = [];
  let off = 0;
  const add = (a: ArrayBufferView, target?: number) => {
    const u = new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
    views.push({ buffer: 0, byteOffset: off, byteLength: u.byteLength, ...(target ? { target } : {}) });
    parts.push(u);
    const p = pad4(u.byteLength) - u.byteLength;
    if (p) parts.push(new Uint8Array(p));
    off += pad4(u.byteLength);
    return views.length - 1;
  };
  const ARRAY = 34962,
    INDEX = 34963;
  const v = [add(fPos, ARRAY), add(fNor, ARRAY), add(fUv, ARRAY), add(fIdx, INDEX), add(oPos, ARRAY), add(oNor, ARRAY), add(oIdx, INDEX)];
  const imgView = img ? add(img.bytes) : -1;

  const minmax = (a: Float32Array) => {
    const mn = [Infinity, Infinity, Infinity],
      mx = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < a.length; i += 3)
      for (let k = 0; k < 3; k++) {
        mn[k] = Math.min(mn[k], a[i + k]);
        mx[k] = Math.max(mx[k], a[i + k]);
      }
    return { min: mn, max: mx };
  };
  const F = 5126,
    U16 = 5123;
  const accessors = [
    { bufferView: v[0], componentType: F, count: 4, type: "VEC3", ...minmax(fPos) },
    { bufferView: v[1], componentType: F, count: 4, type: "VEC3" },
    { bufferView: v[2], componentType: F, count: 4, type: "VEC2" },
    { bufferView: v[3], componentType: U16, count: 6, type: "SCALAR" },
    { bufferView: v[4], componentType: F, count: 20, type: "VEC3", ...minmax(oPos) },
    { bufferView: v[5], componentType: F, count: 20, type: "VEC3" },
    { bufferView: v[6], componentType: U16, count: 30, type: "SCALAR" },
  ];
  const edgeMat = { name: "edge", pbrMetallicRoughness: { baseColorFactor: [...EDGE.map(lin), 1], metallicFactor: 0, roughnessFactor: 0.9 } };
  const frontMat = img ? { name: "painting", pbrMetallicRoughness: { baseColorTexture: { index: 0 }, metallicFactor: 0, roughnessFactor: 0.85 } } : edgeMat;
  const json = {
    asset: { version: "2.0", generator: "advent-2026/life-size-art-ar" },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ name: "painting", mesh: 0 }],
    meshes: [
      {
        name: "painting",
        primitives: [
          { attributes: { POSITION: 0, NORMAL: 1, TEXCOORD_0: 2 }, indices: 3, material: 0 },
          { attributes: { POSITION: 4, NORMAL: 5 }, indices: 6, material: 1 },
        ],
      },
    ],
    materials: [frontMat, edgeMat],
    ...(img
      ? {
          textures: [{ source: 0, sampler: 0 }],
          samplers: [{ magFilter: 9729, minFilter: 9987, wrapS: 33071, wrapT: 33071 }],
          images: [{ bufferView: imgView, mimeType: img.mime }],
        }
      : {}),
    accessors,
    bufferViews: views,
    buffers: [{ byteLength: off }],
  };

  // GLB：ヘッダ 12 バイト、JSON の塊（空白で 4 バイトにそろえる）、BIN の塊
  let jsonBytes = new TextEncoder().encode(JSON.stringify(json));
  const jp = pad4(jsonBytes.length);
  if (jp !== jsonBytes.length) {
    const t = new Uint8Array(jp).fill(0x20);
    t.set(jsonBytes);
    jsonBytes = t;
  }
  const total = 12 + 8 + jsonBytes.length + 8 + off;
  const out = new Uint8Array(total);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, 0x46546c67, true); // "glTF"
  dv.setUint32(4, 2, true);
  dv.setUint32(8, total, true);
  dv.setUint32(12, jsonBytes.length, true);
  dv.setUint32(16, 0x4e4f534a, true); // "JSON"
  out.set(jsonBytes, 20);
  let p = 20 + jsonBytes.length;
  dv.setUint32(p, off, true);
  dv.setUint32(p + 4, 0x004e4942, true); // "BIN"
  p += 8;
  for (const part of parts) {
    out.set(part, p);
    p += part.byteLength;
  }
  return out;
}
