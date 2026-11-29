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

/** 全体を見るときの、画面の縦の半分（見やすい縮尺の単位）。ボイジャー1号（R≈101）まで入る */
const HALF = 85;
/** 視野 45° のときの「距離1で見える高さ」。点の大きさを、遠近ありの視点と同じに見せるために使う */
const UNIT_H = 2 * Math.tan(((45 / 2) * Math.PI) / 180);
/**
 * 全体を見る向き：黄道から30°上から、ボイジャー1号の進む向き（へびつかい座の方、黄経約255°）を横から見る。
 * 前の向き（真上寄り）では、ボイジャー1号がほぼカメラの方へ進んでいて、太陽の近くに重なって見えた
 */
const HOME_DIR = new THREE.Vector3(0.84, 0.5, 0.225).normalize();

export class SolarScene {
  readonly scene = new THREE.Scene();
  /**
   * 全体を見るカメラは遠近なし（正投影）。遠近ありだと、拡大（カメラを近づける）したときに、
   * 黄道から高く離れたボイジャー1号が、惑星に対して画面の上で動いて見えた（位置は正しくても、ずれたように見える）
   */
  private ortho = new THREE.OrthographicCamera(-HALF, HALF, HALF, -HALF, 1, 8000);
  /** 探査機から見るときだけ、遠近ありのカメラ */
  private persp = new THREE.PerspectiveCamera(45, 1, 0.001, 5000);
  private camera: THREE.OrthographicCamera | THREE.PerspectiveCamera = this.ortho;
  private renderer: THREE.WebGLRenderer;
  private labels = new CSS2DRenderer();
  readonly controls: OrbitControls;
  private follow: THREE.Vector3 | null = null;
  /** 近づいて見るときの拡大率（着いたら null） */
  private wantZoom: number | null = null;
  private home = new THREE.Vector3(0, -10, 0);
  onFrame: () => void = () => {};

  constructor(private el: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    el.appendChild(this.renderer.domElement);
    this.labels.domElement.className = "s-labels";
    el.appendChild(this.labels.domElement);
    this.scene.background = new THREE.Color(0x05070d);
    this.controls = new OrbitControls(this.ortho, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.minZoom = 0.3;
    this.controls.maxZoom = 3000;
    // 自分で回したり拡大したりしたら、自動で近づくのをやめる
    this.controls.addEventListener("start", () => (this.wantZoom = null));
    this.placeHome();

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
    sun.userData.base = 0.06;
    this.scene.add(sun);

    new ResizeObserver(() => this.resize()).observe(el);
    this.resize();
    this.renderer.setAnimationLoop(() => this.frame());
  }

  /** 全体を見る位置に置く（正投影なので、カメラの距離は見え方に関係しない。拡大は zoom） */
  private placeHome() {
    this.home.set(0, -10, 0);
    this.controls.target.copy(this.home);
    this.ortho.position.copy(this.home).addScaledVector(HOME_DIR, 3000);
    this.ortho.zoom = 1;
    this.ortho.updateProjectionMatrix();
    this.controls.update();
  }

  /** 点（惑星・探査機）。画面上の大きさは距離によらず一定 */
  marker(name: string, color: string, size: number, cls = ""): Marker {
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow(color), transparent: true, depthWrite: false, sizeAttenuation: false }));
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

  /** 探査機から見る：遠近ありのカメラを pos に置き、target を見る。fov（度）は細くして遠くの小さな物を大きく見せる */
  lookFrom(pos: THREE.Vector3, target: THREE.Vector3, fov: number) {
    this.follow = null;
    this.wantZoom = null;
    this.camera = this.persp;
    this.controls.object = this.persp;
    this.home.copy(target);
    this.controls.target.copy(target);
    this.persp.position.copy(pos);
    this.persp.fov = fov;
    this.persp.updateProjectionMatrix();
    this.controls.update();
  }

  /**
   * 点（画面上の大きさが一定のもの）の大きさ。sizeAttenuation: false の点は、遠近ありでは視野の角度で、
   * 遠近なしでは見えている範囲の広さ（拡大率）で大きさが変わるので、毎回そろえる
   */
  private scalePoints() {
    const f = this.camera === this.persp ? this.persp.fov / 45 : (this.ortho.top - this.ortho.bottom) / this.ortho.zoom / UNIT_H;
    this.scene.traverse((o) => {
      if ((o as THREE.Sprite).isSprite && o.userData.base) o.scale.setScalar(o.userData.base * f);
    });
  }

  /** ふつうの視点（全体）に戻す */
  resetView() {
    this.follow = null;
    this.wantZoom = null;
    this.camera = this.ortho;
    this.controls.object = this.ortho;
    this.placeHome();
  }

  /** 見る中心を、なめらかに動かす */
  setFollow(v: THREE.Vector3 | null) {
    this.follow = v;
  }

  /** v を中心にして、半径 radius（見やすい縮尺の単位）ほどが画面の縦の半分に入るまで、なめらかに拡大する */
  focus(v: THREE.Vector3, radius: number) {
    this.follow = v;
    this.wantZoom = HALF / radius;
  }

  private resize() {
    const w = this.el.clientWidth,
      h = this.el.clientHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h, false);
    this.labels.setSize(w, h);
    const a = w / h;
    this.ortho.left = -HALF * a;
    this.ortho.right = HALF * a;
    this.ortho.updateProjectionMatrix();
    this.persp.aspect = a;
    this.persp.updateProjectionMatrix();
  }

  private frame() {
    this.onFrame();
    const target = this.follow ?? this.home;
    const d = target.clone().sub(this.controls.target).multiplyScalar(0.08);
    this.controls.target.add(d);
    this.camera.position.add(d);
    if (this.wantZoom != null && this.camera === this.ortho) {
      // 拡大率は掛け算で効くので、対数で近づける
      const next = this.ortho.zoom * Math.pow(this.wantZoom / this.ortho.zoom, 0.08);
      this.ortho.zoom = next;
      this.ortho.updateProjectionMatrix();
      if (Math.abs(Math.log(next / this.wantZoom)) < 0.01) this.wantZoom = null;
    }
    this.controls.update();
    this.scalePoints();
    this.renderer.render(this.scene, this.camera);
    this.labels.render(this.scene, this.camera);
  }
}
