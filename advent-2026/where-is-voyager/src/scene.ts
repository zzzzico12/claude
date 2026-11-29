// 太陽系の3D（three.js）。位置は太陽中心・黄道座標（au）。three.js の y を黄道の北にする
// 見やすい縮尺：太陽からの距離 r（au）を、向きはそのままに R = K·log2(1 + r/R0) に縮める（地球 1 au とボイジャー 170 au を同じ画面に）
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { CSS2DObject, CSS2DRenderer } from "three/addons/renderers/CSS2DRenderer.js";
import type { Vec } from "../lib/track.js";

const K = 12;
const R0 = 0.5;
/** 実際の縮尺：1 au を何単位にするか */
const REAL = 0.6;

export type Scale = "log" | "real";

/** 黄道座標（au）→ 画面の座標 */
export function toScene(p: Vec, scale: Scale): THREE.Vector3 {
  const [x, y, z] = p;
  const r = Math.hypot(x, y, z);
  const R = scale === "log" ? K * Math.log2(1 + r / R0) : r * REAL;
  const f = r > 0 ? R / r : 0;
  // 黄道の x,y を画面の x,-z に、黄道の北（z）を画面の上（y）に
  return new THREE.Vector3(x * f, z * f, -y * f);
}

function glow(color: string, inner = 0.15): THREE.Texture {
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const g = c.getContext("2d")!;
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, "#ffffff");
  grad.addColorStop(inner, color);
  grad.addColorStop(1, "rgba(0,0,0,0)");
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export function label(text: string, cls = ""): CSS2DObject {
  const d = document.createElement("div");
  d.className = `s-label ${cls}`;
  d.textContent = text;
  return new CSS2DObject(d);
}

export interface Marker {
  sprite: THREE.Sprite;
  label: CSS2DObject;
}

export class SolarScene {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(45, 1, 0.01, 5000);
  private renderer: THREE.WebGLRenderer;
  private labels = new CSS2DRenderer();
  readonly controls: OrbitControls;
  private follow: THREE.Vector3 | null = null;
  /** 近づいて見るときの、カメラと中心の距離（着いたら null） */
  private wantDist: number | null = null;
  private home = new THREE.Vector3();
  onFrame: () => void = () => {};

  constructor(private el: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    el.appendChild(this.renderer.domElement);
    this.labels.domElement.className = "s-labels";
    el.appendChild(this.labels.domElement);
    this.scene.background = new THREE.Color(0x05070d);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    // 見やすい縮尺で、いちばん遠いボイジャー1号（R≈101）まで入るように引いて見る
    this.camera.position.set(0, 150, 224);
    // ボイジャー2号は海王星のあと黄道の南（画面の下）へ向かうので、見る中心を少し下に
    this.home.set(0, -18, 0);
    this.controls.target.copy(this.home);
    // 自分で回したり拡大したりしたら、自動で近づくのをやめる
    this.controls.addEventListener("start", () => (this.wantDist = null));

    // 飾りの星（実際の星の位置ではない）
    const n = 1500;
    const pos = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const v = new THREE.Vector3().randomDirection().multiplyScalar(1500 + Math.random() * 1000);
      pos.set([v.x, v.y, v.z], i * 3);
    }
    const sg = new THREE.BufferGeometry();
    sg.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    this.scene.add(new THREE.Points(sg, new THREE.PointsMaterial({ color: 0xbfcaff, size: 1.3, sizeAttenuation: false, transparent: true, opacity: 0.6 })));

    // 太陽
    // 太陽も画面上の大きさを一定にする（実際の縮尺で探査機から見ると、太陽は点にしか見えないので）
    const sun = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow("#ffcc55", 0.25), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, sizeAttenuation: false }));
    sun.scale.setScalar(0.06);
    sun.userData.base = 0.06;
    this.scene.add(sun);

    new ResizeObserver(() => this.resize()).observe(el);
    this.resize();
    this.renderer.setAnimationLoop(() => this.frame());
  }

  /** 点（惑星・探査機）。画面上の大きさは距離によらず一定 */
  marker(name: string, color: string, size: number, cls = ""): Marker {
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow(color), transparent: true, depthWrite: false, sizeAttenuation: false }));
    sprite.scale.setScalar(0.02 * size);
    sprite.userData.base = 0.02 * size;
    const l = label(name, cls);
    l.center.set(-0.15, 0.5);
    sprite.add(l);
    this.scene.add(sprite);
    return { sprite, label: l };
  }

  /** 線（軌道・旅の跡） */
  line(points: THREE.Vector3[], color: string, opacity: number): THREE.Line {
    const g = new THREE.BufferGeometry().setFromPoints(points);
    const l = new THREE.Line(g, new THREE.LineBasicMaterial({ color, transparent: true, opacity }));
    this.scene.add(l);
    return l;
  }

  /** 探査機から見る：カメラを pos に置き、target を見る。fov（度）は細くして遠くの小さな物を大きく見せる */
  lookFrom(pos: THREE.Vector3, target: THREE.Vector3, fov: number) {
    this.follow = null;
    this.wantDist = null;
    this.home.copy(target);
    this.controls.target.copy(target);
    this.camera.position.copy(pos);
    this.camera.fov = fov;
    this.camera.near = 0.001;
    this.scalePoints(fov / 45);
    this.camera.updateProjectionMatrix();
    this.controls.update();
  }

  /** 点（画面上の大きさが一定のもの）は視野の角度で大きさが決まるので、細い視野では同じ割合で小さくする */
  private scalePoints(f: number) {
    this.scene.traverse((o) => {
      if ((o as THREE.Sprite).isSprite && o.userData.base) o.scale.setScalar(o.userData.base * f);
    });
  }

  /** ふつうの視点に戻す */
  resetView() {
    this.follow = null;
    this.wantDist = null;
    this.scalePoints(1);
    this.camera.fov = 45;
    this.camera.near = 0.01;
    this.camera.updateProjectionMatrix();
    this.home.set(0, -18, 0);
    this.controls.target.copy(this.home);
    this.camera.position.set(0, 150, 224);
    this.controls.update();
  }

  /** 見る中心を、なめらかに動かす（null なら太陽） */
  setFollow(v: THREE.Vector3 | null) {
    this.follow = v;
  }

  /** v を中心にして、カメラを距離 dist まで、なめらかに近づける */
  focus(v: THREE.Vector3, dist: number) {
    this.follow = v;
    this.wantDist = dist;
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
    this.onFrame();
    const target = this.follow ?? this.home;
    const d = target.clone().sub(this.controls.target).multiplyScalar(0.08);
    this.controls.target.add(d);
    this.camera.position.add(d);
    if (this.wantDist != null) {
      const off = this.camera.position.clone().sub(this.controls.target);
      const len = off.length();
      const next = len + (this.wantDist - len) * 0.08;
      this.camera.position.copy(this.controls.target).add(off.setLength(next));
      if (Math.abs(next - this.wantDist) < this.wantDist * 0.01) this.wantDist = null;
    }
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
    this.labels.render(this.scene, this.camera);
  }
}
