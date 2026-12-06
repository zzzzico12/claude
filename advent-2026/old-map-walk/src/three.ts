// 立体で見る・古地図の上を歩く（three.js）
//
// - 地面：古地図（地図帳の 1 枚ずつ）。マスクの形を三角形に分け、頂点を「画素 → 位置合わせの 1 次式 → 緯度経度 → 原点からの m」に置く
//   画像は NYPL の IIIF から直接（長い辺 1536 画素）。遠くなった地図は外す（スマホの画像の記憶を食うので）
// - 今の建物：NYC の建物の外形（/api/buildings 経由で NYC Open Data）。地図の年より前に建った建物はれんが色、あとの建物は白い半透明
// - 昔の建物：古地図の建物の形（NYPL Building Inspector）と、地図帳から AI が読んだ階数（public/data/old-buildings.json）
// - 見方は 2 つ：上から回して見る（OrbitControls）／目の高さ 1.6 m で歩く（キー・ドラッグ・画面のボタン）
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { applyAffine, fitAffine, type Gcp } from "../lib/geo.js";

export interface SheetLike {
  id: string;
  year: number;
  bbox: [number, number, number, number];
  map: { resource: { id: string; width: number; height: number }; gcps: { resource: [number, number]; geo: [number, number] }[]; resourceMask: [number, number][] };
}
export interface OldBuilding {
  id: string;
  /** [経度, 緯度] の外形 */
  ring: [number, number][];
  stories: number | null;
  basement?: boolean;
  material?: string;
  year: number;
}
export interface NowBuilding {
  bin: string;
  /** 高さ（フィート） */
  h: number;
  /** 建った年 */
  y: number | null;
  rings: [number, number][][];
}

const FT = 0.3048;
/** 1 階の高さ（m）。昔の建物の階数から高さにする目安 */
export const STORY_M = 3.6;
const EYE = 1.6;
const WALK = 1.4; // m/秒（人の歩く速さ）
const RUN = 8;
const MAX_SHEETS = 28;
const PAPER = 0xe9dfc8;
const SKY = 0xdfe6ea;

export class ThreeView {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera: THREE.PerspectiveCamera;
  private controls: OrbitControls;
  private ground = new THREE.Group();
  private now = new THREE.Group();
  private old = new THREE.Group();
  private lat0 = 0;
  private lon0 = 0;
  private raf = 0;
  private loader = new THREE.TextureLoader();
  private disposed = false;
  private mats = {
    nowBefore: new THREE.MeshLambertMaterial({ color: 0xb5573a }),
    nowAfter: new THREE.MeshLambertMaterial({ color: 0xffffff, transparent: true, opacity: 0.35, depthWrite: false }),
    brick: new THREE.MeshLambertMaterial({ color: 0xd98b7a }),
    frame: new THREE.MeshLambertMaterial({ color: 0xe8c66a }),
    stone: new THREE.MeshLambertMaterial({ color: 0x8fb3c9 }),
    unknown: new THREE.MeshLambertMaterial({ color: 0xbfb4a0, transparent: true, opacity: 0.6 }),
  };
  // 歩く
  walking = false;
  private yaw = 0;
  private pitch = 0;
  private keys = new Set<string>();
  /** 画面のボタンで押している向き（前 +1・後 -1、右 +1・左 -1） */
  pad = { f: 0, s: 0, t: 0 };
  private last = performance.now();
  /** ぶつかる建物の外形（x, z の m）。地図の年にあった建物（今もある古い建物・昔の建物）だけ。あとにできた建物は通り抜ける */
  private solids: { pts: [number, number][]; minx: number; maxx: number; minz: number; maxz: number; group: "now" | "old" }[] = [];
  /** 歩いて動いたときに呼ぶ（読み足し用） */
  onMove: ((lat: number, lon: number) => void) | null = null;

  constructor(private el: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.renderer.setClearColor(PAPER);
    el.prepend(this.renderer.domElement);
    this.camera = new THREE.PerspectiveCamera(50, 1, 0.3, 6000);
    this.camera.position.set(-180, 320, 420);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.maxPolarAngle = Math.PI * 0.47;
    this.controls.minDistance = 40;
    this.controls.maxDistance = 1800;
    this.scene.add(new THREE.HemisphereLight(0xfff6e6, 0x8a7a60, 1.6));
    const sun = new THREE.DirectionalLight(0xffffff, 1.6);
    sun.position.set(-300, 600, 250);
    this.scene.add(sun, this.ground, this.now, this.old);
    this.scene.fog = new THREE.Fog(PAPER, 900, 2600);
    new ResizeObserver(() => this.resize()).observe(el);
    this.resize();
    this.bindWalk();
    const loop = (t: number) => {
      if (this.disposed) return;
      const dt = Math.min(0.1, (t - this.last) / 1000);
      this.last = t;
      if (this.walking) this.step(dt);
      else this.controls.update();
      this.renderer.render(this.scene, this.camera);
      this.raf = requestAnimationFrame(loop);
    };
    this.raf = requestAnimationFrame(loop);
  }

  private resize() {
    const w = this.el.clientWidth,
      h = this.el.clientHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  /** 緯度経度 → 原点からの m（x：東、z：南） */
  private xz([lon, lat]: [number, number]): [number, number] {
    return [(lon - this.lon0) * 111_320 * Math.cos((this.lat0 * Math.PI) / 180), -(lat - this.lat0) * 110_574];
  }
  private lonlat(x: number, z: number): [number, number] {
    return [this.lon0 + x / (111_320 * Math.cos((this.lat0 * Math.PI) / 180)), this.lat0 - z / 110_574];
  }
  /** 今いる（見ている）場所の緯度経度 */
  here(): { lat: number; lon: number } {
    const p = this.walking ? this.camera.position : this.controls.target;
    const [lon, lat] = this.lonlat(p.x, p.z);
    return { lat, lon };
  }

  setOrigin(lat: number, lon: number) {
    this.lat0 = lat;
    this.lon0 = lon;
    for (const g of [this.ground, this.now, this.old]) clear(g);
  }

  // ---------- 地面（古地図） ----------
  /** 古地図を足す（すでにあるものは飛ばす）。今いる場所から遠い地図は外して、最大 MAX_SHEETS 枚 */
  addGround(sheets: SheetLike[]) {
    const have = new Set(this.ground.children.map((c) => c.userData.id as string));
    for (const s of sheets) {
      if (have.has(s.id)) continue;
      const gcps: Gcp[] = s.map.gcps.map((g) => ({ px: g.resource, geo: g.geo }));
      const t = fitAffine(gcps);
      if (!t) continue;
      const { width: W, height: H, id } = s.map.resource;
      const geo = new THREE.ShapeGeometry(new THREE.Shape(s.map.resourceMask.map(([x, y]) => new THREE.Vector2(x, y))));
      const pos = geo.attributes.position;
      const uv = new Float32Array(pos.count * 2);
      // 新しい版ほど上に（年で少しだけ持ち上げる）
      const lift = 0.002 * (s.year - 1750);
      for (let k = 0; k < pos.count; k++) {
        const px: [number, number] = [pos.getX(k), pos.getY(k)];
        const [x, z] = this.xz(applyAffine(t, px));
        pos.setXYZ(k, x, lift, z);
        uv[2 * k] = px[0] / W;
        uv[2 * k + 1] = 1 - px[1] / H;
      }
      geo.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
      geo.computeBoundingSphere();
      const mat = new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -(s.year - 1750) / 10 });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.renderOrder = s.year;
      mesh.userData = { id: s.id, iiif: id, W, H, res: 0 };
      this.texture(mesh, 1536);
      this.ground.add(mesh);
    }
    this.prune(this.ground, MAX_SHEETS);
  }

  /** 地図の画像を、長い辺 px 画素で読み込んで貼る（読み終わったら前の画像を捨てる） */
  private texture(mesh: THREE.Mesh, px: number) {
    const u = mesh.userData as { iiif: string; W: number; H: number; res: number };
    const want = Math.min(px, Math.max(u.W, u.H));
    if (u.res === want) return;
    u.res = want;
    const size = u.W >= u.H ? `${want},` : `,${want}`;
    this.loader.load(`${u.iiif}/full/${size}/0/default.jpg`, (tex) => {
      const mat = mesh.material as THREE.MeshBasicMaterial;
      if (this.disposed || !mesh.parent || u.res !== want) return tex.dispose();
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = this.renderer.capabilities.getMaxAnisotropy();
      mat.map?.dispose();
      mat.map = tex;
      mat.needsUpdate = true;
    });
  }

  /** 歩いているとき：足元に近い 2 枚だけ細かい画像（長い辺 4096 画素）に、ほかは 1536 画素に戻す */
  private sharpenNear() {
    const p = this.camera.position;
    const max = Math.min(4096, this.renderer.capabilities.maxTextureSize);
    const byDist = [...this.ground.children]
      .map((c) => ({ c: c as THREE.Mesh, d: (c as THREE.Mesh).geometry.boundingSphere!.center.distanceTo(new THREE.Vector3(p.x, 0, p.z)) - (c as THREE.Mesh).geometry.boundingSphere!.radius }))
      .sort((a, b) => a.d - b.d);
    byDist.forEach(({ c }, i) => this.texture(c, this.walking && i < 2 ? max : 1536));
  }

  /** 今いる場所から遠いものから外す */
  private prune(g: THREE.Group, max: number) {
    if (g.children.length <= max) return;
    const p = this.walking ? this.camera.position : this.controls.target;
    const far = [...g.children]
      .map((c) => ({ c, d: (c as THREE.Mesh).geometry.boundingSphere?.center.distanceTo(new THREE.Vector3(p.x, 0, p.z)) ?? 0 }))
      .sort((a, b) => b.d - a.d)
      .slice(0, g.children.length - max);
    for (const { c } of far) disposeMesh(g, c);
  }

  // ---------- 建物 ----------
  addNow(features: NowBuilding[], mapYear: number) {
    const have = new Set(this.now.children.map((c) => c.userData.bin as string));
    for (const f of features) {
      if (have.has(f.bin)) continue;
      have.add(f.bin);
      const h = f.h * FT;
      if (!(h > 0)) continue;
      const before = f.y != null && f.y > 0 && f.y <= mapYear;
      for (const ring of f.rings) {
        if (before) this.addSolid(ring, "now");
        const mesh = this.extrude(ring, h, before ? this.mats.nowBefore : this.mats.nowAfter);
        if (mesh) {
          mesh.userData = { bin: f.bin };
          this.now.add(mesh);
        }
      }
    }
    this.prune(this.now, 6000);
  }

  addOld(buildings: OldBuilding[]) {
    const have = new Set(this.old.children.map((c) => c.userData.id as string));
    for (const b of buildings) {
      if (have.has(b.id)) continue;
      const h = b.stories != null ? b.stories * STORY_M : 1.5;
      const m = b.stories == null ? this.mats.unknown : ((this.mats as Record<string, THREE.Material>)[b.material ?? "brick"] ?? this.mats.brick);
      const mesh = this.extrude(b.ring, h, m);
      if (b.stories != null) this.addSolid(b.ring, "old");
      if (mesh) {
        mesh.userData = { id: b.id };
        this.old.add(mesh);
      }
    }
  }

  private addSolid(ring: [number, number][], group: "now" | "old") {
    const pts = ring.map((p) => this.xz(p));
    const xs = pts.map((p) => p[0]),
      zs = pts.map((p) => p[1]);
    this.solids.push({ pts, minx: Math.min(...xs), maxx: Math.max(...xs), minz: Math.min(...zs), maxz: Math.max(...zs), group });
  }

  /** その点（x, z）が、見えている「ぶつかる建物」の中か（体の幅 0.3 m を足す） */
  private blocked(x: number, z: number): boolean {
    const r = 0.3;
    for (const b of this.solids) {
      if (x < b.minx - r || x > b.maxx + r || z < b.minz - r || z > b.maxz + r) continue;
      if (!(b.group === "now" ? this.now.visible : this.old.visible)) continue;
      if (inside([x, z], b.pts) || inside([x + r, z], b.pts) || inside([x - r, z], b.pts) || inside([x, z + r], b.pts) || inside([x, z - r], b.pts)) return true;
    }
    return false;
  }

  /** 建物の中なら、いちばん近い道の上（建物の外）に出す */
  private toStreet(x: number, z: number): [number, number] {
    if (!this.blocked(x, z)) return [x, z];
    for (let rad = 2; rad <= 120; rad += 2)
      for (let a = 0; a < 360; a += 15) {
        const nx = x + rad * Math.cos((a * Math.PI) / 180),
          nz = z + rad * Math.sin((a * Math.PI) / 180);
        if (!this.blocked(nx, nz)) return [nx, nz];
      }
    return [x, z];
  }

  show(which: "now" | "old", on: boolean) {
    (which === "now" ? this.now : this.old).visible = on;
  }

  private extrude(ring: [number, number][], h: number, mat: THREE.Material): THREE.Mesh | null {
    if (ring.length < 4) return null;
    // 東を x、北を shape の y にして押し出し、立てる（x 軸で回す）
    const pts = ring.map((p) => {
      const [x, z] = this.xz(p);
      return new THREE.Vector2(x, -z);
    });
    const geo = new THREE.ExtrudeGeometry(new THREE.Shape(pts), { depth: h, bevelEnabled: false });
    geo.rotateX(-Math.PI / 2);
    geo.computeBoundingSphere();
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.y = 0.3;
    return mesh;
  }

  // ---------- 歩く ----------
  /** 歩く／上から見る を切り替える。歩くときは、上から見ていた場所の真ん中に、カメラの向きで立つ */
  setWalking(on: boolean) {
    if (on === this.walking) return;
    this.walking = on;
    this.controls.enabled = !on;
    if (on) {
      const t = this.controls.target;
      const dir = new THREE.Vector3().subVectors(t, this.camera.position);
      this.yaw = Math.atan2(-dir.x, -dir.z);
      this.pitch = 0;
      const [sx, sz] = this.toStreet(t.x, t.z);
      this.camera.position.set(sx, EYE, sz);
      this.camera.fov = 70;
      this.scene.fog = new THREE.Fog(SKY, 60, 420);
      this.renderer.setClearColor(SKY);
      this.applyLook();
      this.sharpenNear();
    } else {
      const p = this.camera.position.clone();
      this.camera.fov = 50;
      this.scene.fog = new THREE.Fog(PAPER, 900, 2600);
      this.renderer.setClearColor(PAPER);
      this.controls.target.set(p.x, 0, p.z);
      this.sharpenNear();
      this.camera.position.set(p.x + 200 * Math.sin(this.yaw), 300, p.z + 200 * Math.cos(this.yaw));
    }
    this.camera.updateProjectionMatrix();
    this.lastReport = this.camera.position.clone();
  }

  private applyLook() {
    this.camera.rotation.order = "YXZ";
    this.camera.rotation.set(this.pitch, this.yaw, 0);
  }

  private lastReport = new THREE.Vector3();
  private step(dt: number) {
    const k = this.keys;
    const f = (k.has("w") || k.has("arrowup") ? 1 : 0) - (k.has("s") || k.has("arrowdown") ? 1 : 0) + this.pad.f;
    const s = (k.has("d") ? 1 : 0) - (k.has("a") ? 1 : 0) + this.pad.s;
    // 矢印キーの左右は向きを変える
    const turn = (k.has("arrowleft") ? 1 : 0) - (k.has("arrowright") ? 1 : 0) - this.pad.t;
    if (turn) {
      this.yaw += turn * 1.6 * dt;
      this.applyLook();
    }
    if (f || s) {
      const v = (k.has("shift") ? RUN : WALK) * (this.pad.f || this.pad.s ? this.padSpeed : 1) * dt;
      const fx = -Math.sin(this.yaw),
        fz = -Math.cos(this.yaw);
      const dx = (fx * f - fz * s) * v,
        dz = (fz * f + fx * s) * v;
      const p = this.camera.position;
      // 壁にぶつかったら、ぶつからない向きの分だけ進む（壁に沿ってすべる）
      if (!this.blocked(p.x + dx, p.z + dz)) {
        p.x += dx;
        p.z += dz;
      } else if (!this.blocked(p.x + dx, p.z)) p.x += dx;
      else if (!this.blocked(p.x, p.z + dz)) p.z += dz;
      p.y = EYE;
      if (this.camera.position.distanceTo(this.lastReport) > 60) {
        this.lastReport.copy(this.camera.position);
        this.sharpenNear();
        const [lon, lat] = this.lonlat(this.camera.position.x, this.camera.position.z);
        this.onMove?.(lat, lon);
      }
    }
  }
  /** 画面のボタンの速さの倍率（歩く・走る） */
  padSpeed = 1;

  private bindWalk() {
    const el = this.renderer.domElement;
    const down = (e: KeyboardEvent) => {
      if (!this.walking || (e.target as HTMLElement)?.tagName === "INPUT") return;
      const key = e.key.toLowerCase();
      if (["w", "a", "s", "d", "arrowup", "arrowdown", "arrowleft", "arrowright", "shift"].includes(key)) {
        this.keys.add(key);
        e.preventDefault();
      }
    };
    const up = (e: KeyboardEvent) => this.keys.delete(e.key.toLowerCase());
    addEventListener("keydown", down);
    addEventListener("keyup", up);
    addEventListener("blur", () => this.keys.clear());
    this.unbind = () => {
      removeEventListener("keydown", down);
      removeEventListener("keyup", up);
    };
    // ドラッグで見回す（マウス・指）
    let drag: { x: number; y: number } | null = null;
    el.addEventListener("pointerdown", (e) => {
      if (!this.walking) return;
      drag = { x: e.clientX, y: e.clientY };
      el.setPointerCapture(e.pointerId);
    });
    el.addEventListener("pointermove", (e) => {
      if (!this.walking || !drag) return;
      this.yaw += (e.clientX - drag.x) * 0.005;
      this.pitch = Math.max(-1.2, Math.min(1.2, this.pitch + (e.clientY - drag.y) * 0.004));
      drag = { x: e.clientX, y: e.clientY };
      this.applyLook();
    });
    const end = () => (drag = null);
    el.addEventListener("pointerup", end);
    el.addEventListener("pointercancel", end);
  }
  private unbind = () => {};

  dispose() {
    this.disposed = true;
    this.solids = [];
    cancelAnimationFrame(this.raf);
    this.unbind();
    for (const g of [this.ground, this.now, this.old]) clear(g);
    for (const m of Object.values(this.mats)) m.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}

function inside([x, y]: [number, number], ring: [number, number][]): boolean {
  let c = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i],
      [xj, yj] = ring[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}

function disposeMesh(g: THREE.Group, c: THREE.Object3D) {
  g.remove(c);
  const m = c as THREE.Mesh;
  m.geometry?.dispose();
  const mat = m.material as THREE.MeshBasicMaterial | undefined;
  // 建物の材質は使い回しているので、地面（画像つき）だけ捨てる
  if (mat?.map) {
    mat.map.dispose();
    mat.dispose();
  }
}
function clear(g: THREE.Group) {
  for (const c of [...g.children]) disposeMesh(g, c);
}

/** 約 200 m の升目ごとに、今の建物を取る（/api/buildings。NYC Open Data をサーバーでやり直し・キャッシュ） */
export async function fetchNowBuildings(lat: number, lon: number): Promise<NowBuilding[]> {
  const res = await fetch(`/api/buildings?lat=${lat.toFixed(4)}&lon=${lon.toFixed(4)}`);
  const d = (await res.json()) as { buildings?: NowBuilding[]; error?: string };
  if (!res.ok || !d.buildings) throw new Error(d.error ?? `今の建物 ${res.status}`);
  return d.buildings;
}
