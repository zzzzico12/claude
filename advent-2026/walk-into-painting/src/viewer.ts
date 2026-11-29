// 絵を奥行きで押し出した3D（three.js）。マウスやスマホの傾きでカメラを少し動かし、絵の中をのぞき込むように見せる
// - 奥行きの画像（近いほど白）で、細かいメッシュの頂点を手前に押し出す（CPU で一度だけ。押した場所を正しく拾うため）
// - 奥行きの境目（人と背景の間など）は、押し出すと引き伸ばされた三角形になるので、奥行きを少しぼかしてから使う
import * as THREE from "three";

export interface ViewerOptions {
  /** 奥行きの強さ（絵の幅に対する、いちばん手前と奥の差） */
  strength: number;
  /** 中へ歩く（0：絵の前、1：絵の中へ） */
  walk: number;
  /** 奥行きの画像を表示する */
  showDepth: boolean;
}

export class Viewer {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(40, 1, 0.01, 50);
  private renderer: THREE.WebGLRenderer;
  private mesh: THREE.Mesh | null = null;
  private depth: Float32Array | null = null;
  private dw = 0;
  private dh = 0;
  private aspect = 1;
  private photo: THREE.Texture | null = null;
  private depthTex: THREE.Texture | null = null;
  /** -1〜1：マウスや傾きでのぞき込む向き */
  private look = new THREE.Vector2();
  private lookTarget = new THREE.Vector2();
  private marker: THREE.Mesh;
  opts: ViewerOptions = { strength: 0.35, walk: 0, showDepth: false };
  onPick: (u: number, v: number) => void = () => {};

  constructor(private el: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    el.appendChild(this.renderer.domElement);
    this.marker = new THREE.Mesh(new THREE.RingGeometry(0.018, 0.026, 32), new THREE.MeshBasicMaterial({ color: 0xffd166, depthTest: false, transparent: true }));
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

  /** 絵と奥行きを読む */
  async load(imageUrl: string, depthUrl: string, width: number, height: number) {
    const [photo, depthImg] = await Promise.all([new THREE.TextureLoader().loadAsync(imageUrl), loadImage(depthUrl)]);
    photo.colorSpace = THREE.SRGBColorSpace;
    photo.anisotropy = 4;
    this.photo?.dispose();
    this.photo = photo;
    this.aspect = width / height;
    // 奥行きを読み、少しぼかす（境目の引き伸ばしを和らげる）
    const c = document.createElement("canvas");
    c.width = depthImg.width;
    c.height = depthImg.height;
    const g = c.getContext("2d")!;
    g.filter = "blur(2px)";
    g.drawImage(depthImg, 0, 0);
    const px = g.getImageData(0, 0, c.width, c.height).data;
    this.dw = c.width;
    this.dh = c.height;
    this.depth = new Float32Array(c.width * c.height);
    for (let i = 0; i < this.depth.length; i++) this.depth[i] = px[i * 4] / 255;
    this.depthTex?.dispose();
    this.depthTex = new THREE.Texture(depthImg);
    this.depthTex.needsUpdate = true;
    this.marker.visible = false;
    this.build();
  }

  private depthAt(u: number, v: number): number {
    if (!this.depth) return 0;
    const x = Math.min(this.dw - 1, Math.max(0, Math.round(u * (this.dw - 1))));
    const y = Math.min(this.dh - 1, Math.max(0, Math.round((1 - v) * (this.dh - 1))));
    return this.depth[y * this.dw + x];
  }

  /** メッシュを作り直す（絵を変えたとき・奥行きの強さを変えたとき） */
  build() {
    if (!this.photo || !this.depth) return;
    if (this.mesh) {
      this.scene.remove(this.mesh);
      this.mesh.geometry.dispose();
    }
    // 横幅 1 の板。縦は絵の比率。長い辺を 320 に区切る
    const w = this.aspect >= 1 ? 1 : this.aspect,
      h = this.aspect >= 1 ? 1 / this.aspect : 1;
    const segX = Math.round(320 * w),
      segY = Math.round(320 * h);
    const geo = new THREE.PlaneGeometry(w, h, segX, segY);
    const pos = geo.getAttribute("position") as THREE.BufferAttribute;
    const uv = geo.getAttribute("uv") as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) pos.setZ(i, (this.depthAt(uv.getX(i), uv.getY(i)) - 0.5) * this.opts.strength * Math.max(w, h));
    geo.computeVertexNormals();
    const mat = new THREE.MeshBasicMaterial({ map: this.opts.showDepth ? this.depthTex : this.photo, side: THREE.DoubleSide });
    this.mesh = new THREE.Mesh(geo, mat);
    this.scene.add(this.mesh);
    this.resize();
  }

  setShowDepth(on: boolean) {
    this.opts.showDepth = on;
    if (this.mesh) (this.mesh.material as THREE.MeshBasicMaterial).map = on ? this.depthTex : this.photo;
    if (this.mesh) (this.mesh.material as THREE.MeshBasicMaterial).needsUpdate = true;
  }

  private pick(e: PointerEvent) {
    if (!this.mesh) return;
    const r = this.renderer.domElement.getBoundingClientRect();
    const p = new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    const ray = new THREE.Raycaster();
    ray.setFromCamera(p, this.camera);
    const hit = ray.intersectObject(this.mesh)[0];
    if (!hit?.uv) return;
    this.marker.position.copy(hit.point).add(new THREE.Vector3(0, 0, 0.002));
    this.marker.visible = true;
    this.onPick(hit.uv.x, 1 - hit.uv.y);
  }

  /** 絵が画面に収まる距離（縦・横の大きい方に合わせる） */
  private fitDistance(): number {
    const w = this.aspect >= 1 ? 1 : this.aspect,
      h = this.aspect >= 1 ? 1 / this.aspect : 1;
    const vfov = (this.camera.fov * Math.PI) / 180;
    const dh = h / 2 / Math.tan(vfov / 2);
    const dw = w / 2 / (Math.tan(vfov / 2) * this.camera.aspect);
    return Math.max(dh, dw) * 1.08;
  }

  private resize() {
    const w = this.el.clientWidth,
      h = this.el.clientHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  private frame() {
    this.look.lerp(this.lookTarget, 0.08);
    const d = this.fitDistance();
    // 中へ歩く：絵の前（d）から、絵のすぐ前（d の 25%）まで
    const z = d * (1 - 0.75 * this.opts.walk);
    // のぞき込む：カメラを横・縦にずらし、絵の中心（少し奥）を見る
    const swing = 0.22 * z;
    this.camera.position.set(this.look.x * swing, -this.look.y * swing * 0.7, z + 0.05);
    this.camera.lookAt(0, 0, -this.opts.strength * 0.15);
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
