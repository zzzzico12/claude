// 絵の中へ歩く3D（three.js）
// - 推定した奥行き（近いほど白＝視差）を距離に直し、絵の各点を、画家の目（原点）から見て同じ位置に見える3D空間の点に置き直す
//   （点 = 方向 × 距離。原点から見ると元の絵とぴったり同じに見え、前に進むと手前のものが横を通り過ぎる）
// - 手前の層（元の奥行き）と奥の層（手前の人や柱を取り除いた後ろの景色）の2枚。手前の層は、奥行きの境目をまたぐ三角形を描かない
//   （引き伸ばされた面になるため）。その穴からは、AI（LaMa）で描き足した奥の層が見える（scripts/inpaint.py）
// - マウスやスマホの傾きで目の位置を少しずらし、絵の真ん中の奥を見続ける（のぞき込む）
import * as THREE from "three";
import { erode } from "./layers.js";

export interface ViewerOptions {
  /** 奥行きの強さ（0〜1。いちばん奥が、いちばん手前の何倍遠いか：2〜30倍） */
  strength: number;
  /** 中へ歩く（0：画家の目の位置、1：奥へ進めるところまで） */
  walk: number;
  /** 奥行きの画像を表示する */
  showDepth: boolean;
}

/** 絵の横（縦長なら縦）の画角。名画を見る目の画角として、ふつうのカメラくらい */
const PAINT_FOV = (50 * Math.PI) / 180;
/** いちばん手前の距離 */
const NEAR = 1;
/** 三角形の頂点の距離の比がこれを超えたら、境目として描かない */
const CUT = 1.12;
/** まわり（EDGE_R px）の中で、いちばん奥といちばん手前の距離の比がこれを超えたら、境目として描かない（なだらかな境目も切るため） */
const EDGE = 1.25;
const EDGE_R = 3;

export class Viewer {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(40, 1, 0.02, 200);
  private renderer: THREE.WebGLRenderer;
  private mesh: THREE.Mesh | null = null;
  private backMesh: THREE.Mesh | null = null;
  /** 深い層：さらに奥の景色と、絵の外（まわり）に描き足した景色。動き出したら見せる */
  private deepMesh: THREE.Mesh | null = null;
  private deep: Float32Array | null = null;
  private deepTex: THREE.Texture | null = null;
  private ddw = 0;
  private ddh = 0;
  /** 深い層の、絵の外の広さ（元の絵の幅・高さに対する割合） */
  private pad = { padX: 0, padY: 0 };
  /** 奥へ進める距離 */
  private walkMax = 1;
  /** 切った境目の三角形。はじめの位置では元の絵どおりに見せ、動き出したら薄くして消す */
  private edgeMesh: THREE.Mesh | null = null;
  private back: Float32Array | null = null;
  /** まわりでいちばん近い・遠い視差（境目を見つける） */
  private nearest: Float32Array | null = null;
  private farthest: Float32Array | null = null;
  private backTex: THREE.Texture | null = null;
  private depth: Float32Array | null = null;
  private dw = 0;
  private dh = 0;
  private aspect = 1;
  private photo: THREE.Texture | null = null;
  private depthTex: THREE.Texture | null = null;
  /** -1〜1：マウスや傾きでのぞき込む向き */
  private look = new THREE.Vector2();
  private lookTarget = new THREE.Vector2();
  /** いま進んでいる量（0〜1、なめらかに opts.walk へ近づける） */
  private walkNow = 0;
  /** 絵の真ん中あたりの距離（のぞき込むときに見続ける点） */
  private focus = 4;
  private far = 11;
  private marker: THREE.Mesh;
  opts: ViewerOptions = { strength: 0.5, walk: 0, showDepth: false };
  onPick: (u: number, v: number) => void = () => {};
  /** ホイール・キーで進んだとき（スライダーを合わせる） */
  onWalk: (walk: number) => void = () => {};

  constructor(private el: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    el.appendChild(this.renderer.domElement);
    this.marker = new THREE.Mesh(new THREE.RingGeometry(0.6, 0.9, 32), new THREE.MeshBasicMaterial({ color: 0xffd166, depthTest: false, transparent: true }));
    this.marker.renderOrder = 10;
    this.marker.visible = false;
    this.scene.add(this.marker);

    // マウス：画面の中の位置でのぞき込む向きを決める
    el.addEventListener("pointermove", (e) => {
      if (e.pointerType !== "mouse") return;
      const r = el.getBoundingClientRect();
      this.lookTarget.set(((e.clientX - r.left) / r.width) * 2 - 1, ((e.clientY - r.top) / r.height) * 2 - 1);
    });
    el.addEventListener("pointerleave", () => this.lookTarget.set(0, 0));
    // ホイールで前へ・後ろへ
    el.addEventListener(
      "wheel",
      (e) => {
        e.preventDefault();
        this.setWalk(this.opts.walk - e.deltaY * 0.0012);
      },
      { passive: false },
    );
    // キー：↑ W で前へ、↓ S で後ろへ
    window.addEventListener("keydown", (e) => {
      if ((e.target as HTMLElement)?.tagName === "INPUT") return;
      if (e.key === "ArrowUp" || e.key === "w") this.setWalk(this.opts.walk + 0.05);
      else if (e.key === "ArrowDown" || e.key === "s") this.setWalk(this.opts.walk - 0.05);
      else return;
      e.preventDefault();
    });
    // 押した場所（ドラッグとの区別：あまり動かなかったときだけ）
    let down: { x: number; y: number } | null = null;
    el.addEventListener("pointerdown", (e) => (down = { x: e.clientX, y: e.clientY }));
    el.addEventListener("pointerup", (e) => {
      if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) < 8) this.pick(e);
      down = null;
    });
    new ResizeObserver(() => this.resize()).observe(el);
    this.resize();
    this.renderer.setAnimationLoop(() => this.frame());
  }

  setWalk(w: number) {
    this.opts.walk = Math.max(0, Math.min(1, w));
    this.onWalk(this.opts.walk);
  }

  /** スマホの傾き（DeviceOrientation）。beta：前後、gamma：左右。持ったときの角度からの差で動かす */
  private base: { b: number; g: number } | null = null;
  tilt(beta: number, gamma: number) {
    this.base ??= { b: beta, g: gamma };
    const clamp = (x: number) => Math.max(-1, Math.min(1, x));
    this.lookTarget.set(clamp((gamma - this.base.g) / 20), clamp((beta - this.base.b) / 20));
  }
  resetTilt() {
    this.base = null;
  }

  /** 絵と奥行きを読む。base は "/paintings/<id>"。奥の層（AI で描き足した絵とその奥行き）は scripts/inpaint.py で作ったもの */
  async load(base: string, width: number, height: number, pad: { padX: number; padY: number }) {
    const tl = new THREE.TextureLoader();
    const [photo, backTex, deepTex, depthImg, backImg, deepImg] = await Promise.all([
      tl.loadAsync(`${base}.jpg`),
      tl.loadAsync(`${base}-back.jpg`),
      tl.loadAsync(`${base}-deep.jpg`),
      loadImage(`${base}-depth.png`),
      loadImage(`${base}-back-depth.png`),
      loadImage(`${base}-deep-depth.png`),
    ]);
    this.deepTex?.dispose();
    this.deepTex = deepTex;
    this.pad = pad;
    for (const t of [photo, backTex, deepTex]) {
      t.colorSpace = THREE.SRGBColorSpace;
      t.anisotropy = 4;
    }
    this.photo?.dispose();
    this.photo = photo;
    this.backTex?.dispose();
    this.backTex = backTex;
    this.aspect = width / height;
    // 奥行きを読む（ぼかさない。境目をはっきりさせて、またぐ三角形を切るため）
    const read = (img: HTMLImageElement) => {
      const c = document.createElement("canvas");
      c.width = img.width;
      c.height = img.height;
      const g = c.getContext("2d")!;
      g.drawImage(img, 0, 0);
      const px = g.getImageData(0, 0, c.width, c.height).data;
      const a = new Float32Array(c.width * c.height);
      for (let i = 0; i < a.length; i++) a[i] = px[i * 4] / 255;
      return a;
    };
    this.dw = depthImg.width;
    this.dh = depthImg.height;
    this.depth = read(depthImg);
    this.back = read(backImg);
    this.deep = read(deepImg);
    this.ddw = deepImg.width;
    this.ddh = deepImg.height;
    // 境目を見つける：まわりでいちばん遠い・近い視差
    this.farthest = erode(this.depth, this.dw, this.dh, EDGE_R, EDGE_R);
    this.nearest = erode(this.depth.map((x) => -x), this.dw, this.dh, EDGE_R, EDGE_R).map((x) => -x);
    this.depthTex?.dispose();
    this.depthTex = new THREE.Texture(depthImg);
    this.depthTex.needsUpdate = true;
    this.marker.visible = false;
    this.opts.walk = this.walkNow = 0;
    this.onWalk(0);
    this.build();
  }

  private depthAt(u: number, v: number, src = this.depth): number {
    if (!src) return 0;
    const x = Math.min(this.dw - 1, Math.max(0, Math.round(u * (this.dw - 1))));
    const y = Math.min(this.dh - 1, Math.max(0, Math.round((1 - v) * (this.dh - 1))));
    return src[y * this.dw + x];
  }

  /** 視差（0〜1、近いほど大きい）→ 距離。視差 1 が NEAR、0 が far。視差は距離の逆数に比例するので、逆数の上でまっすぐつなぐ */
  private distance(d: number): number {
    const inv = d * (1 / NEAR - 1 / this.far) + 1 / this.far;
    return 1 / inv;
  }

  /** 絵の縦・横の画角の tan（半分） */
  private paintTan(): { tx: number; ty: number } {
    const t = Math.tan(PAINT_FOV / 2);
    return this.aspect >= 1 ? { tx: t, ty: t / this.aspect } : { tx: t * this.aspect, ty: t };
  }

  /** メッシュを作り直す（絵を変えたとき・奥行きの強さを変えたとき） */
  build() {
    if (!this.photo || !this.depth) return;
    for (const m of [this.mesh, this.backMesh, this.edgeMesh, this.deepMesh]) {
      if (!m) continue;
      this.scene.remove(m);
      m.geometry.dispose();
    }
    // いちばん奥が、いちばん手前の何倍遠いか（2〜30倍）
    this.far = NEAR * (2 + 28 * this.opts.strength ** 1.5);
    const { tx, ty } = this.paintTan();
    const segX = Math.round(320 * Math.min(1, this.aspect)),
      segY = Math.round(320 * Math.min(1, 1 / this.aspect));
    // 画家の目（原点）から、絵の (u, v) の方向へ距離 z のところに頂点を置く。scale は奥の層を少しだけ奥へ（手前の層と重ならないように）
    const place = (src: Float32Array, scale: number) => {
      const geo = new THREE.PlaneGeometry(1, 1, segX, segY);
      const pos = geo.getAttribute("position") as THREE.BufferAttribute;
      const uv = geo.getAttribute("uv") as THREE.BufferAttribute;
      const ds: number[] = [];
      for (let i = 0; i < pos.count; i++) {
        const u = uv.getX(i),
          v = uv.getY(i);
        const z = this.distance(this.depthAt(u, v, src)) * scale;
        ds.push(z);
        pos.setXYZ(i, (u * 2 - 1) * tx * z, (v * 2 - 1) * ty * z, -z);
      }
      return { geo, ds };
    };
    // 深い層：絵の外まで広い板。(u, v) は広い板の上の位置なので、元の絵の位置に直してから向きを決める
    {
      const { padX, padY } = this.pad;
      const geo = new THREE.PlaneGeometry(1, 1, Math.round(segX * 0.6), Math.round(segY * 0.6));
      const pos = geo.getAttribute("position") as THREE.BufferAttribute;
      const uv = geo.getAttribute("uv") as THREE.BufferAttribute;
      for (let i = 0; i < pos.count; i++) {
        const ue = uv.getX(i),
          ve = uv.getY(i);
        const x = Math.min(this.ddw - 1, Math.round(ue * (this.ddw - 1))),
          y = Math.min(this.ddh - 1, Math.round((1 - ve) * (this.ddh - 1)));
        const z = this.distance(this.deep![y * this.ddw + x]) * 1.06;
        const u = ue * (1 + 2 * padX) - padX,
          v = ve * (1 + 2 * padY) - padY;
        pos.setXYZ(i, (u * 2 - 1) * tx * z, (v * 2 - 1) * ty * z, -z);
      }
      geo.computeBoundingSphere();
      this.deepMesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ map: this.opts.showDepth ? this.depthTex : this.deepTex, side: THREE.DoubleSide, transparent: true, opacity: 0 }));
      this.scene.add(this.deepMesh);
    }
    const backPart = place(this.back!, 1.03);
    backPart.geo.computeBoundingSphere();
    this.backMesh = new THREE.Mesh(backPart.geo, new THREE.MeshBasicMaterial({ map: this.opts.showDepth ? this.depthTex : this.backTex, side: THREE.DoubleSide }));
    this.scene.add(this.backMesh);
    const { geo, ds } = place(this.depth, 1);
    // 奥行きの境目をまたぐ三角形（3つの頂点の距離が大きく違う）は描かない。引き伸ばされた面になるため
    const idx = geo.getIndex()!;
    const uvs = geo.getAttribute("uv") as THREE.BufferAttribute;
    const edge = new Uint8Array(ds.length);
    for (let i = 0; i < ds.length; i++) {
      const u = uvs.getX(i),
        v = uvs.getY(i);
      edge[i] = this.distance(this.depthAt(u, v, this.farthest)) / this.distance(this.depthAt(u, v, this.nearest)) > EDGE ? 1 : 0;
    }
    const keep: number[] = [],
      cut: number[] = [];
    for (let t = 0; t < idx.count; t += 3) {
      const i0 = idx.getX(t),
        i1 = idx.getX(t + 1),
        i2 = idx.getX(t + 2);
      const a = ds[i0],
        b = ds[i1],
        c = ds[i2];
      if (!(edge[i0] && edge[i1] && edge[i2]) && Math.max(a, b, c) / Math.min(a, b, c) < CUT) keep.push(i0, i1, i2);
      else cut.push(i0, i1, i2);
    }
    const edgeGeo = geo.clone();
    edgeGeo.setIndex(cut);
    edgeGeo.computeBoundingSphere();
    this.edgeMesh = new THREE.Mesh(edgeGeo, new THREE.MeshBasicMaterial({ map: this.opts.showDepth ? this.depthTex : this.photo, side: THREE.DoubleSide, transparent: true, depthWrite: false }));
    this.edgeMesh.renderOrder = 1;
    this.scene.add(this.edgeMesh);
    geo.setIndex(keep);
    ds.sort((a, b) => a - b);
    this.focus = ds[Math.floor(ds.length / 2)];
    // 奥へ進める距離：遠いほうから2割くらいのところまでの 4 割ほど。これより先は、描き足した地面が引き伸ばされてぼやける（真ん中あたりより短くはしない）
    this.walkMax = Math.max(this.focus * 0.85, ds[Math.floor(ds.length * 0.8)] * 0.42);
    geo.computeBoundingSphere();
    const mat = new THREE.MeshBasicMaterial({ map: this.opts.showDepth ? this.depthTex : this.photo, side: THREE.DoubleSide });
    this.mesh = new THREE.Mesh(geo, mat);
    this.scene.add(this.mesh);
    this.resize();
  }

  setShowDepth(on: boolean) {
    this.opts.showDepth = on;
    for (const [m, tex] of [
      [this.mesh, this.photo],
      [this.edgeMesh, this.photo],
      [this.backMesh, this.backTex],
      [this.deepMesh, this.deepTex],
    ] as const) {
      if (!m) continue;
      (m.material as THREE.MeshBasicMaterial).map = on ? this.depthTex : tex;
      (m.material as THREE.MeshBasicMaterial).needsUpdate = true;
    }
  }

  private pick(e: PointerEvent) {
    if (!this.mesh) return;
    const r = this.renderer.domElement.getBoundingClientRect();
    const p = new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    const ray = new THREE.Raycaster();
    ray.setFromCamera(p, this.camera);
    const hit = ray.intersectObjects([this.mesh, this.backMesh, this.deepMesh].filter((m): m is THREE.Mesh => !!m))[0];
    if (!hit?.uv) return;
    let u = hit.uv.x,
      v = hit.uv.y;
    if (hit.object === this.deepMesh) {
      // 広い板の上の位置 → 元の絵の位置。絵の外（AI が描き足したところ）は解説しない
      u = u * (1 + 2 * this.pad.padX) - this.pad.padX;
      v = v * (1 + 2 * this.pad.padY) - this.pad.padY;
      if (u < 0 || u > 1 || v < 0 || v > 1) return;
    }
    // 目印は、押したところの少し手前に置く（距離に合わせて大きさを変え、いつも同じ大きさに見せる）
    const toCam = this.camera.position.clone().sub(hit.point);
    this.marker.position.copy(hit.point).add(toCam.multiplyScalar(0.02));
    this.marker.visible = true;
    this.onPick(u, 1 - v);
  }

  private resize() {
    const w = this.el.clientWidth,
      h = this.el.clientHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    // 画家の目の位置で、絵がちょうど収まる画角
    const { tx, ty } = this.paintTan();
    const t = Math.max(ty, tx / this.camera.aspect) * 1.04;
    this.camera.fov = (2 * Math.atan(t) * 180) / Math.PI;
    this.camera.updateProjectionMatrix();
  }

  private frame() {
    this.look.lerp(this.lookTarget, 0.08);
    this.walkNow += (this.opts.walk - this.walkNow) * 0.08;
    // 中へ歩く：walkMax まで進める（手前のものは横を通り過ぎる）
    const z = -this.walkNow * this.walkMax;
    // のぞき込む：目を横・縦にずらし、前方の真ん中あたり（focus の距離）を見続ける
    const ahead = Math.max(this.focus + z, this.focus * 0.4); // 見続ける点までの距離（進むほど近くなる）
    const swing = 0.12 * this.focus;
    this.camera.position.set(this.look.x * swing, -this.look.y * swing * 0.6, z);
    this.camera.lookAt(0, 0, z - ahead);
    // 境目：画家の目の位置から離れるほど薄く（少し動いただけで、引き伸ばされた面は見えなくなる）
    if (this.edgeMesh) {
      const moved = this.walkNow * 6 + this.look.length() * 1.5;
      const mat = this.edgeMesh.material as THREE.MeshBasicMaterial;
      mat.opacity = Math.max(0, 1 - moved);
      this.edgeMesh.visible = mat.opacity > 0.01;
      // 深い層（絵の外の景色）は、動き出したら見せる。はじめの位置では額縁の中の絵のまま
      if (this.deepMesh) {
        const dm = this.deepMesh.material as THREE.MeshBasicMaterial;
        dm.opacity = Math.min(1, moved * 0.8);
        this.deepMesh.visible = dm.opacity > 0.01;
      }
    }
    // 目印は、いつもこちらを向き、同じ大きさに見えるように
    if (this.marker.visible) {
      this.marker.lookAt(this.camera.position);
      this.marker.scale.setScalar(this.camera.position.distanceTo(this.marker.position) * 0.022);
    }
    this.renderer.render(this.scene, this.camera);
  }
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((res, rej) => {
    const i = new Image();
    i.crossOrigin = "anonymous";
    i.onload = () => res(i);
    i.onerror = rej;
    i.src = url;
  });
}
