// 空のドーム（three.js）。自分を中心に、半径10km の地面とドーム（空）を描き、飛行機を本当の3Dの位置に置く
// 座標：1単位 = 1 km。x が東、y が上、-z が北。高さも同じ縮尺（10km 先・高さ 1km の飛行機は、見上げる角度 約6°）
// 2つの見方：「外から見る」（ドームを斜め上から）と「見上げる」（自分の目の高さから空を見上げる。ドームの線が見上げる角度）
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { CSS2DObject, CSS2DRenderer } from "three/addons/renderers/CSS2DRenderer.js";

export const R = 10;
const EYE = 0.0017; // 目の高さ 1.7 m

export type View = "outside" | "lookup";

/** 緯度・経度・高さ（m）を、自分を中心にした東・上・北の座標（km）に */
export function toLocal(lat0: number, lon0: number, lat: number, lon: number, altM: number | null): THREE.Vector3 {
  const north = (lat - lat0) * 110.574;
  const east = (lon - lon0) * 111.32 * Math.cos((lat0 * Math.PI) / 180);
  return new THREE.Vector3(east, Math.max(0, (altM ?? 0) / 1000), -north);
}

function glow(color: string): THREE.Texture {
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const g = c.getContext("2d")!;
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, "#ffffff");
  grad.addColorStop(0.2, color);
  grad.addColorStop(1, "rgba(0,0,0,0)");
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function label(text: string, cls: string): CSS2DObject {
  const d = document.createElement("div");
  d.className = cls;
  d.textContent = text;
  return new CSS2DObject(d);
}

export interface PlaneObj {
  sprite: THREE.Sprite;
  label: CSS2DObject;
  trail: THREE.Line;
  drop: THREE.Line;
}

const WHITE = glow("#dfe8ff");
const GOLD = glow("#ffd166");

export class SkyDome {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(50, 1, 0.0005, 200);
  private renderer: THREE.WebGLRenderer;
  private labels = new CSS2DRenderer();
  private controls: OrbitControls;
  private raycaster = new THREE.Raycaster();
  view: View = "outside";
  onFrame: (dt: number) => void = () => {};
  onPick: (key: string) => void = () => {};
  /** 外から見る見方で、いちばん遠くまで引いたとき（地球儀に戻る） */
  onZoomOut: () => void = () => {};
  private zoomOutFired = false;
  active = true;
  private last = performance.now();

  constructor(private el: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    el.appendChild(this.renderer.domElement);
    this.labels.domElement.className = "d-labels";
    el.appendChild(this.labels.domElement);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.enablePan = false;
    this.controls.addEventListener("change", () => {
      if (this.active && this.view === "outside" && !this.zoomOutFired && this.camera.position.distanceTo(this.controls.target) > 50) {
        this.zoomOutFired = true;
        this.onZoomOut();
      }
    });

    // 地面：半径10km の円と、2.5km ごとの輪
    // 地面は不透明にする（半透明だと、奥にある飛行機の点の上に地面が描かれて、点が消えた）
    const ground = new THREE.Mesh(new THREE.CircleGeometry(R, 96), new THREE.MeshBasicMaterial({ color: 0x0f2244 }));
    ground.rotation.x = -Math.PI / 2;
    ground.renderOrder = -1;
    this.scene.add(ground);
    for (const r of [2.5, 5, 7.5, 10]) this.scene.add(this.ring(r, 0.001, r === 10 ? 0x6d8fd6 : 0x2f4b80, r === 10 ? 0.9 : 0.7));
    // 方角
    for (const [name, x, z] of [
      ["N", 0, -1],
      ["E", 1, 0],
      ["S", 0, 1],
      ["W", -1, 0],
    ] as const) {
      const l = label(name, `d-dir ${name === "N" ? "north" : ""}`);
      l.position.set(x * (R + 0.8), 0, z * (R + 0.8));
      l.userData.dir = name;
      this.scene.add(l);
    }
    // 自分
    const me = new THREE.Mesh(new THREE.SphereGeometry(0.12, 16, 16), new THREE.MeshBasicMaterial({ color: 0x5ad1ff }));
    this.scene.add(me);
    const meL = label("", "d-me");
    meL.position.set(0, 0.35, 0);
    meL.userData.me = true;
    this.scene.add(meL);

    // ドーム（空）：見上げる角度 15°・30°・45°・60°・75° の輪と、30° ごとの縦の線
    const dome = new THREE.Group();
    const lineMat = new THREE.LineBasicMaterial({ color: 0x8fb3ff, transparent: true, opacity: 0.18 });
    for (const e of [15, 30, 45, 60, 75]) {
      const a = (e * Math.PI) / 180;
      const ring = this.ring(R * Math.cos(a), R * Math.sin(a), 0x8fb3ff, 0.18);
      dome.add(ring);
      const l = label(`${e}°`, "d-elev");
      l.position.set(0, R * Math.sin(a), -R * Math.cos(a));
      dome.add(l);
    }
    for (let az = 0; az < 360; az += 30) {
      const pts: THREE.Vector3[] = [];
      for (let e = 0; e <= 90; e += 3) {
        const a = (e * Math.PI) / 180,
          b = (az * Math.PI) / 180;
        pts.push(new THREE.Vector3(Math.sin(b) * R * Math.cos(a), R * Math.sin(a), -Math.cos(b) * R * Math.cos(a)));
      }
      dome.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), lineMat));
    }
    this.scene.add(dome);

    this.setView("outside");
    this.renderer.domElement.addEventListener("click", (e) => this.pick(e));
    new ResizeObserver(() => this.resize()).observe(el);
    this.resize();
    this.renderer.setAnimationLoop(() => this.frame());
  }

  setMeLabel(text: string) {
    this.scene.traverse((o) => {
      if (o instanceof CSS2DObject && o.userData.me) o.element.textContent = text;
    });
  }

  private ring(r: number, y: number, color: number, opacity: number): THREE.Line {
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i <= 96; i++) {
      const a = (i / 96) * Math.PI * 2;
      pts.push(new THREE.Vector3(Math.cos(a) * r, y, Math.sin(a) * r));
    }
    return new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color, transparent: true, opacity }));
  }

  /** 見方を切り替える */
  setView(v: View) {
    this.view = v;
    this.zoomOutFired = false;
    const c = this.controls;
    if (v === "outside") {
      this.camera.fov = 50;
      // 南の上空から北を向いて見る（北が奥、東が右）
      this.camera.position.set(0, 13, 19);
      c.target.set(0, 1.5, 0);
      c.minDistance = 4;
      // 52 まで引けるようにし、50 を越えたら地球儀に戻る
      c.maxDistance = 52;
      c.minPolarAngle = 0;
      c.maxPolarAngle = Math.PI / 2 - 0.05;
      c.rotateSpeed = 1;
      c.enableZoom = true;
    } else {
      // 目の高さに立って、南の空を見上げる。ドラッグで見回す（カメラのすぐ前を中心に回す）
      this.camera.fov = 80;
      this.camera.position.set(0, EYE, 0);
      c.target.set(0, EYE + 0.0006, -0.0008);
      c.minDistance = c.maxDistance = 0.001;
      c.minPolarAngle = 0.05;
      c.maxPolarAngle = Math.PI - 0.05;
      c.rotateSpeed = -0.4;
      c.enableZoom = false;
    }
    this.camera.updateProjectionMatrix();
    c.update();
    this.labels.domElement.classList.toggle("lookup", v === "lookup");
  }

  /** 見上げる見方で、向き（度。北から時計回り）と見上げる角度（度）の方を向く */
  lookToward(azimuthDeg: number, elevationDeg: number) {
    if (this.view !== "lookup") return;
    const a = (azimuthDeg * Math.PI) / 180,
      e = (elevationDeg * Math.PI) / 180;
    const d = 0.001;
    this.controls.target.set(Math.sin(a) * Math.cos(e) * d, EYE + Math.sin(e) * d, -Math.cos(a) * Math.cos(e) * d);
    this.controls.update();
  }

  /** 飛行機の点・名前・軌跡・地面までの線 */
  addPlane(key: string, text: string): PlaneObj {
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: WHITE, transparent: true, depthWrite: false, sizeAttenuation: false }));
    sprite.scale.setScalar(0.05);
    sprite.userData.key = key;
    const l = label(text, "d-plane");
    l.center.set(-0.12, 0.5);
    sprite.add(l);
    const trail = new THREE.Line(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: 0xdfe8ff, transparent: true, opacity: 0.75 }));
    const drop = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]), new THREE.LineDashedMaterial({ color: 0x8fb3ff, dashSize: 0.15, gapSize: 0.12, transparent: true, opacity: 0.45 }));
    this.scene.add(sprite, trail, drop);
    return { sprite, label: l, trail, drop };
  }

  removePlane(p: PlaneObj) {
    p.label.element.remove();
    p.sprite.remove(p.label);
    this.scene.remove(p.sprite, p.trail, p.drop);
    p.trail.geometry.dispose();
    p.drop.geometry.dispose();
  }

  /** 位置と軌跡を更新する。first：いちばん見えやすい（金色）、picked：選んでいる */
  updatePlane(p: PlaneObj, pos: THREE.Vector3, trail: THREE.Vector3[], first: boolean, picked: boolean, fade = 1) {
    p.sprite.position.copy(pos);
    const m = p.sprite.material as THREE.SpriteMaterial;
    m.map = first || picked ? GOLD : WHITE;
    m.opacity = fade;
    // 見上げるときは、点の大きさを見やすく少し大きめに
    const s = (picked ? 0.075 : first ? 0.065 : 0.05) * (this.view === "lookup" ? 1.3 : 1);
    p.sprite.scale.setScalar(s);
    p.label.element.classList.toggle("first", first);
    p.label.element.classList.toggle("picked", picked);
    p.label.element.style.opacity = String(fade);
    p.trail.geometry.setFromPoints([...trail, pos]);
    const tm = p.trail.material as THREE.LineBasicMaterial;
    tm.color.set(first || picked ? 0xffd166 : 0xdfe8ff);
    tm.opacity = 0.75 * fade;
    p.drop.geometry.setFromPoints([pos, new THREE.Vector3(pos.x, 0, pos.z)]);
    p.drop.computeLineDistances();
    p.drop.visible = this.view === "outside";
  }

  /** 画面を押したところの飛行機 */
  private pick(e: MouseEvent) {
    const r = this.renderer.domElement.getBoundingClientRect();
    const v = new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    this.raycaster.setFromCamera(v, this.camera);
    const sprites = this.scene.children.filter((o): o is THREE.Sprite => (o as THREE.Sprite).isSprite);
    // 点は小さいので、画面の上で近いものを選ぶ（光線との当たりではなく、画面上の距離）
    let best: { key: string; d: number } | null = null;
    for (const s of sprites) {
      const p = s.position.clone().project(this.camera);
      if (p.z > 1) continue;
      const d = Math.hypot(((p.x - v.x) * r.width) / 2, ((p.y - v.y) * r.height) / 2);
      if (d < 28 && (!best || d < best.d)) best = { key: s.userData.key, d };
    }
    if (best) this.onPick(best.key);
  }

  private resize() {
    const w = this.el.clientWidth,
      h = this.el.clientHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h, false);
    this.labels.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  private frame() {
    if (!this.active) return;
    const n = performance.now();
    const dt = Math.min(0.1, (n - this.last) / 1000);
    this.last = n;
    this.onFrame(dt);
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
    this.labels.render(this.scene, this.camera);
  }
}
