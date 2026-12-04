// 地球儀（three.js）。世界中の飛行機を点で出し、飛んできた道（明るい線）と、これから行き先までの弧（薄い線）を引く。
// 地球儀全体の位置は数時間前のもの（薄い点、動かさない）。拡大したところは今の位置（明るい点。2分ごとの位置のあいだは、速さと向きで進める）
// 座標：地球の半径を 1 にする。緯度・経度 → x = cos(緯度)cos(経度)、y = sin(緯度)、z = -cos(緯度)sin(経度)
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { CSS2DObject, CSS2DRenderer } from "three/addons/renderers/CSS2DRenderer.js";

const EARTH_KM = 6371;
/** 飛行機は地面から少し浮かせて描く（高さ 10 km は地球の半径の 0.16% しかなく、見えないので） */
const LIFT = 1.006;
/** これからの弧を何本の線で描くか */
const FUTURE_SEG = 12;

export function xyz(lat: number, lon: number, r = 1): THREE.Vector3 {
  const a = (lat * Math.PI) / 180,
    b = (lon * Math.PI) / 180;
  return new THREE.Vector3(Math.cos(a) * Math.cos(b) * r, Math.sin(a) * r, -Math.cos(a) * Math.sin(b) * r);
}

export function latLon(v: THREE.Vector3): [number, number] {
  const n = v.clone().normalize();
  return [(Math.asin(n.y) * 180) / Math.PI, (Math.atan2(-n.z, n.x) * 180) / Math.PI];
}

/** 緯度・経度から、向き（度）に距離 km 進んだところ（大円） */
function move(lat: number, lon: number, trackDeg: number, km: number): [number, number] {
  const d = km / EARTH_KM,
    t = (trackDeg * Math.PI) / 180;
  const a = (lat * Math.PI) / 180,
    b = (lon * Math.PI) / 180;
  const a2 = Math.asin(Math.sin(a) * Math.cos(d) + Math.cos(a) * Math.sin(d) * Math.cos(t));
  const b2 = b + Math.atan2(Math.sin(t) * Math.sin(d) * Math.cos(a), Math.cos(d) - Math.sin(a) * Math.sin(a2));
  return [(a2 * 180) / Math.PI, (b2 * 180) / Math.PI];
}

export interface GlobePlane {
  icao24: string;
  callsign: string;
  lat: number;
  lon: number;
  altM: number | null;
  track: number | null;
  speedKmh: number | null;
  /** 行き先の空港（経路のデータがあるとき） */
  dest?: { lat: number; lon: number };
  /** 16分前までの位置 [緯度, 経度, 緯度, 経度, …]（古い順） */
  trail?: number[];
  /** 今の位置（拡大したところ）か。false は地球儀全体の位置（数時間前） */
  live?: boolean;
}

function dotTexture(): THREE.Texture {
  const c = document.createElement("canvas");
  c.width = c.height = 32;
  const g = c.getContext("2d")!;
  const grad = g.createRadialGradient(16, 16, 0, 16, 16, 16);
  grad.addColorStop(0, "rgba(255,255,255,1)");
  grad.addColorStop(0.4, "rgba(255,255,255,0.8)");
  grad.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = grad;
  g.fillRect(0, 0, 32, 32);
  return new THREE.CanvasTexture(c);
}

export class Globe {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(40, 1, 0.001, 100);
  private renderer: THREE.WebGLRenderer;
  private labels = new CSS2DRenderer();
  readonly controls: OrbitControls;
  private points: THREE.Points;
  /** 飛んできた道（明るい線）と、これから行き先までの弧（薄い線） */
  private trails: THREE.LineSegments;
  private futures: THREE.LineSegments;
  /** 飛んできた道のうち、最後の点から今の位置までの線の終わりの番号（飛行機ごと。-1 は線なし） */
  private trailEnd: Int32Array = new Int32Array(0);
  private futureAt = 0;
  /** 質問の答えで強調する飛行機（金色の点と線） */
  private hiKeys: Set<string> | null = null;
  private hiPoints = new THREE.Points(new THREE.BufferGeometry(), new THREE.PointsMaterial({ size: 7, sizeAttenuation: false, color: 0xffd166, transparent: true, depthWrite: false }));
  private hiLines = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: 0xffd166, transparent: true, opacity: 0.75, depthWrite: false }));
  private planes: GlobePlane[] = [];
  /** 今の位置の時刻（UNIX 秒） */
  private at = 0;
  /** 今の位置を取っている範囲（円） */
  private liveRing = new THREE.LineLoop(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: 0x7fd3ff, transparent: true, opacity: 0.5, depthWrite: false }));
  /** 押した飛行機の、最近の軌跡（adsb.lol） */
  private pickedTrail = new THREE.Line(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: 0xffd166, transparent: true, opacity: 0.9, depthWrite: false }));
  private picked: THREE.Sprite;
  private arc = new THREE.Group();
  private arcLabels: CSS2DObject[] = [];
  private fly: { from: THREE.Vector3; to: THREE.Vector3; start: number; done?: () => void } | null = null;
  pickedKey: string | null = null;
  active = true;
  onPick: (p: GlobePlane | null) => void = () => {};

  constructor(private el: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    el.appendChild(this.renderer.domElement);
    this.labels.domElement.className = "d-labels";
    el.appendChild(this.labels.domElement);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.enablePan = false;
    this.controls.minDistance = 1.08;
    this.controls.maxDistance = 5;
    this.controls.rotateSpeed = 0.5;
    this.controls.zoomSpeed = 0.8;

    // 地球：暗い海、うっすら光る縁、経緯線
    this.scene.add(new THREE.Mesh(new THREE.SphereGeometry(1, 64, 48), new THREE.MeshBasicMaterial({ color: 0x0c1d3d })));
    const rim = new THREE.Mesh(
      new THREE.SphereGeometry(1.06, 64, 48),
      new THREE.ShaderMaterial({
        transparent: true,
        side: THREE.BackSide,
        depthWrite: false,
        vertexShader: "varying vec3 n; void main(){ n = normalize(normalMatrix * normal); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }",
        fragmentShader: "varying vec3 n; void main(){ float i = pow(0.75 - dot(n, vec3(0,0,1.0)), 3.0); gl_FragColor = vec4(0.35,0.55,1.0,1.0) * i; }",
      }),
    );
    this.scene.add(rim);
    const grid: THREE.Vector3[] = [];
    for (let la = -60; la <= 60; la += 30)
      for (let lo = -180; lo < 180; lo += 3) grid.push(xyz(la, lo, 1.0005), xyz(la, lo + 3, 1.0005));
    for (let lo = -180; lo < 180; lo += 30)
      for (let la = -90; la < 90; la += 3) grid.push(xyz(la, lo, 1.0005), xyz(la + 3, lo, 1.0005));
    this.scene.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(grid), new THREE.LineBasicMaterial({ color: 0x24417a, transparent: true, opacity: 0.45 })));

    // 点の色は飛行機ごと（今の位置は明るく、地球儀全体の位置は薄く）
    this.points = new THREE.Points(new THREE.BufferGeometry(), new THREE.PointsMaterial({ size: 4, sizeAttenuation: false, map: dotTexture(), vertexColors: true, transparent: true, depthWrite: false }));
    this.trails = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: 0xffc46b, transparent: true, opacity: 0.55, depthWrite: false }));
    this.futures = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: 0x7fd3ff, transparent: true, opacity: 0.13, depthWrite: false, blending: THREE.AdditiveBlending }));
    (this.hiPoints.material as THREE.PointsMaterial).map = dotTexture();
    this.liveRing.visible = this.pickedTrail.visible = false;
    this.scene.add(this.futures, this.trails, this.points, this.hiLines, this.hiPoints, this.liveRing, this.pickedTrail);

    const tex = dotTexture();
    this.picked = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, color: 0xffd166, sizeAttenuation: false, depthWrite: false }));
    this.picked.scale.setScalar(0.028);
    this.picked.visible = false;
    this.arc.visible = false;
    this.scene.add(this.picked, this.arc);

    // 縦長の画面でも地球全体が入る距離から
    this.camera.position.copy(xyz(30, 138, 4.4));
    this.controls.update();
    this.renderer.domElement.addEventListener("click", (e) => this.pick(e));
    new ResizeObserver(() => this.resize()).observe(el);
    this.resize();
    this.renderer.setAnimationLoop(() => this.frame());
  }

  /** 海岸線：[経度, 緯度, 経度, 緯度, …] の線の並び */
  setCoast(lines: number[][]) {
    const pts: THREE.Vector3[] = [];
    for (const l of lines) for (let i = 2; i < l.length; i += 2) pts.push(xyz(l[i - 1], l[i - 2], 1.001), xyz(l[i + 1], l[i], 1.001));
    this.scene.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: 0x6f9be6, transparent: true, opacity: 0.8 })));
  }

  /** at：今の位置（live の飛行機）の時刻。live でない飛行機（地球儀全体の位置）は、速さと向きで進めない */
  setPlanes(planes: GlobePlane[], at: number) {
    this.planes = planes;
    this.at = at;
    const n = planes.length;
    this.points.geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    const col = new Float32Array(n * 3);
    planes.forEach((p, i) => col.set(p.live ? [1, 0.886, 0.659] : [0.5, 0.47, 0.42], i * 3));
    this.points.geometry.setAttribute("color", new THREE.BufferAttribute(col, 3));
    // 飛んできた道：点と点を線でつなぎ、最後の点から今の位置までの線は、動くたびに終わりを動かす
    const seg: number[] = [];
    this.trailEnd = new Int32Array(n).fill(-1);
    planes.forEach((p, i) => {
      const t = p.trail ?? [];
      if (t.length < 2) return;
      const pts: THREE.Vector3[] = [];
      for (let k = 0; k < t.length; k += 2) pts.push(xyz(t[k], t[k + 1], LIFT));
      for (let k = 1; k < pts.length; k++) seg.push(...pts[k - 1].toArray(), ...pts[k].toArray());
      const last = pts[pts.length - 1];
      seg.push(...last.toArray(), ...last.toArray());
      this.trailEnd[i] = seg.length / 3 - 1;
    });
    this.trails.geometry.dispose();
    this.trails.geometry = new THREE.BufferGeometry();
    this.trails.geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(seg), 3));
    // これから：今の位置から行き先まで、FUTURE_SEG 本の線で大円をたどる
    const withDest = planes.filter((p) => p.dest).length;
    this.futures.geometry.dispose();
    this.futures.geometry = new THREE.BufferGeometry();
    this.futures.geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(withDest * FUTURE_SEG * 6), 3));
    this.futureAt = 0;
    this.place();
  }

  /** 今の位置（2分ごとの位置から、速さと向きで進めたもの。地球儀全体の位置は進めない） */
  private nowOf(p: GlobePlane): [number, number] {
    const dt = p.live ? Math.min(300, Math.max(0, Date.now() / 1000 - this.at)) : 0;
    return p.speedKmh && p.track != null ? move(p.lat, p.lon, p.track, (p.speedKmh / 3600) * dt) : [p.lat, p.lon];
  }

  private place() {
    const pos = this.points.geometry.getAttribute("position") as THREE.BufferAttribute;
    const trail = this.trails.geometry.getAttribute("position") as THREE.BufferAttribute | undefined;
    if (!pos) return;
    // これからの弧は重いので、2秒ごとに作り直す
    const now = performance.now();
    const fut = now - this.futureAt > 2000 ? (this.futures.geometry.getAttribute("position") as THREE.BufferAttribute | undefined) : undefined;
    if (fut) this.futureAt = now;
    let f = 0;
    this.planes.forEach((p, i) => {
      const [la, lo] = this.nowOf(p);
      const v = xyz(la, lo, LIFT);
      pos.setXYZ(i, v.x, v.y, v.z);
      if (trail && this.trailEnd[i] >= 0) trail.setXYZ(this.trailEnd[i], v.x, v.y, v.z);
      if (p.icao24 === this.pickedKey) this.picked.position.copy(v);
      if (fut && p.dest) {
        const a = v.clone().normalize(),
          b = xyz(p.dest.lat, p.dest.lon);
        const ang = a.angleTo(b);
        let prev = v;
        for (let k = 1; k <= FUTURE_SEG; k++) {
          const t = k / FUTURE_SEG;
          const w =
            ang < 1e-4
              ? b.clone()
              : a
                  .clone()
                  .multiplyScalar(Math.sin((1 - t) * ang) / Math.sin(ang))
                  .add(b.clone().multiplyScalar(Math.sin(t * ang) / Math.sin(ang)));
          // 行き先に近づくほど、高さを地面に下ろす
          w.normalize().multiplyScalar(1 + (LIFT - 1) * (1 - t));
          fut.setXYZ(f, prev.x, prev.y, prev.z);
          fut.setXYZ(f + 1, w.x, w.y, w.z);
          f += 2;
          prev = w;
        }
      }
    });
    if (this.hiKeys) this.placeHighlight();
    pos.needsUpdate = true;
    if (trail) trail.needsUpdate = true;
    if (fut) {
      fut.needsUpdate = true;
      this.futures.geometry.computeBoundingSphere();
    }
    this.points.geometry.computeBoundingSphere();
    this.trails.geometry.computeBoundingSphere();
  }

  /** 強調する飛行機を決める（null で元に戻す）。ほかの飛行機は薄くする */
  highlight(keys: string[] | null) {
    this.hiKeys = keys && keys.length ? new Set(keys) : null;
    const dim = !!this.hiKeys;
    (this.points.material as THREE.PointsMaterial).opacity = dim ? 0.25 : 1;
    (this.trails.material as THREE.LineBasicMaterial).opacity = dim ? 0.12 : 0.55;
    (this.futures.material as THREE.LineBasicMaterial).opacity = dim ? 0.03 : 0.13;
    this.hiPoints.visible = this.hiLines.visible = dim;
    if (dim) this.placeHighlight();
  }

  /** 強調する飛行機の点・飛んできた道・行き先までの弧（金色）を作る */
  private placeHighlight() {
    const pts: number[] = [],
      seg: number[] = [];
    for (const p of this.planes) {
      if (!this.hiKeys!.has(p.icao24)) continue;
      const [la, lo] = this.nowOf(p);
      const v = xyz(la, lo, LIFT);
      pts.push(v.x, v.y, v.z);
      const t = p.trail ?? [];
      let prev: THREE.Vector3 | null = null;
      for (let k = 0; k < t.length; k += 2) {
        const w = xyz(t[k], t[k + 1], LIFT);
        if (prev) seg.push(prev.x, prev.y, prev.z, w.x, w.y, w.z);
        prev = w;
      }
      if (prev) seg.push(prev.x, prev.y, prev.z, v.x, v.y, v.z);
      if (p.dest) {
        const a = v.clone().normalize(),
          b = xyz(p.dest.lat, p.dest.lon);
        const ang = a.angleTo(b);
        let q = v;
        for (let k = 1; k <= FUTURE_SEG && ang > 1e-4; k++) {
          const f = k / FUTURE_SEG;
          const w = a
            .clone()
            .multiplyScalar(Math.sin((1 - f) * ang) / Math.sin(ang))
            .add(b.clone().multiplyScalar(Math.sin(f * ang) / Math.sin(ang)))
            .normalize()
            .multiplyScalar(1 + (LIFT - 1) * (1 - f));
          // これからの部分は点線のように、1本おきに描く
          if (k % 2) seg.push(q.x, q.y, q.z, w.x, w.y, w.z);
          q = w;
        }
      }
    }
    this.hiPoints.geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(pts), 3));
    this.hiLines.geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(seg), 3));
    this.hiPoints.geometry.computeBoundingSphere();
    this.hiLines.geometry.computeBoundingSphere();
  }

  /** 強調している飛行機が全部入るところまで寄る */
  fitHighlight() {
    if (!this.hiKeys) return;
    const vs = this.planes.filter((p) => this.hiKeys!.has(p.icao24)).map((p) => xyz(p.lat, p.lon));
    if (!vs.length) return;
    const c = vs.reduce((a, b) => a.add(b), new THREE.Vector3()).normalize();
    const spread = Math.max(...vs.map((v) => v.angleTo(c)));
    const narrow = Math.max(1, 1 / this.camera.aspect);
    const [la, lo] = latLon(c);
    this.flyTo(la, lo, 1 + Math.min(3.4, Math.max(0.3, spread * 2.2 * narrow)));
  }

  /**
   * 押した飛行機の、出発地から行き先までの大円の弧（空港の名前つき）。太い線（チューブ）にして、
   * 飛んできたところは明るく、これからのところは薄く分ける。plane：今の位置（分ける場所）
   */
  showRoute(from: { lat: number; lon: number; name: string } | null, to: { lat: number; lon: number; name: string } | null, plane?: { lat: number; lon: number }): number | null {
    for (const l of this.arcLabels) {
      l.element.remove();
      this.scene.remove(l);
    }
    this.arcLabels = [];
    for (const c of [...this.arc.children]) {
      this.arc.remove(c);
      (c as THREE.Mesh).geometry.dispose();
    }
    if (!from || !to) {
      this.arc.visible = false;
      return null;
    }
    const a = xyz(from.lat, from.lon),
      b = xyz(to.lat, to.lon);
    const ang = a.angleTo(b);
    // 今の位置が、弧のどこまで進んだところか（出発地からの角度 ÷ 全体の角度）
    const done = plane ? Math.min(1, Math.max(0, a.angleTo(xyz(plane.lat, plane.lon)) / ang)) : 0;
    const at = (f: number) => {
      // 球面線形補間で大円をたどり、まん中ほど少し高く
      const v = a
        .clone()
        .multiplyScalar(Math.sin((1 - f) * ang) / Math.sin(ang))
        .add(b.clone().multiplyScalar(Math.sin(f * ang) / Math.sin(ang)));
      return v.normalize().multiplyScalar(1.003 + Math.sin(f * Math.PI) * ang * 0.05);
    };
    const tube = (f0: number, f1: number, opacity: number) => {
      if (f1 - f0 < 0.002) return;
      const pts: THREE.Vector3[] = [];
      for (let i = 0; i <= 48; i++) pts.push(at(f0 + ((f1 - f0) * i) / 48));
      const r = Math.max(0.0015, Math.min(0.004, ang * 0.004));
      this.arc.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 64, r, 6), new THREE.MeshBasicMaterial({ color: 0xffd166, transparent: true, opacity })));
    };
    tube(0, done, 1);
    tube(done, 1, 0.4);
    this.arc.visible = true;
    for (const [p, cls] of [
      [from, "from"],
      [to, "to"],
    ] as const) {
      const d = document.createElement("div");
      d.className = `g-airport ${cls}`;
      d.textContent = p.name;
      const o = new CSS2DObject(d);
      o.position.copy(xyz(p.lat, p.lon, 1.004));
      this.scene.add(o);
      this.arcLabels.push(o);
    }
    return ang;
  }

  /** 見ているところ：画面の真ん中の緯度・経度と、地球の中心からのカメラの距離（1 が地面） */
  view(): { lat: number; lon: number; dist: number } {
    const [lat, lon] = latLon(this.camera.position);
    return { lat, lon, dist: this.camera.position.length() };
  }

  /** 今の位置を取っている範囲の円（null で消す） */
  setLiveArea(center: [number, number] | null, radiusKm = 0) {
    this.liveRing.visible = !!center;
    if (!center) return;
    const pts: THREE.Vector3[] = [];
    for (let k = 0; k < 96; k++) {
      const [la, lo] = move(center[0], center[1], (k * 360) / 96, radiusKm);
      pts.push(xyz(la, lo, 1.002));
    }
    this.liveRing.geometry.dispose();
    this.liveRing.geometry = new THREE.BufferGeometry().setFromPoints(pts);
  }

  /** 押した飛行機の最近の軌跡 [緯度, 経度, …]（古い順）。今の位置までつなぐ。null で消す */
  showPickedTrail(points: number[] | null, now?: { lat: number; lon: number }) {
    this.pickedTrail.visible = !!points && points.length >= 4;
    if (!this.pickedTrail.visible) return;
    const pts: THREE.Vector3[] = [];
    for (let k = 0; k < points!.length; k += 2) pts.push(xyz(points![k], points![k + 1], LIFT));
    if (now) pts.push(xyz(now.lat, now.lon, LIFT));
    this.pickedTrail.geometry.dispose();
    this.pickedTrail.geometry = new THREE.BufferGeometry().setFromPoints(pts);
  }

  select(key: string | null) {
    this.pickedKey = key;
    this.picked.visible = !!key;
    if (!key) {
      this.showRoute(null, null);
      this.showPickedTrail(null);
    }
    // 選んでいるあいだは、ほかの飛行機を薄く（質問の答えで強調しているときは、そのまま）
    if (this.hiKeys) return void this.place();
    (this.points.material as THREE.PointsMaterial).opacity = key ? 0.35 : 1;
    (this.trails.material as THREE.LineBasicMaterial).opacity = key ? 0.2 : 0.55;
    (this.futures.material as THREE.LineBasicMaterial).opacity = key ? 0.04 : 0.13;
    this.place();
  }

  /** 緯度・経度の上空、地球の中心から dist の距離までカメラを動かす */
  flyTo(lat: number, lon: number, dist: number, done?: () => void) {
    this.fly = { from: this.camera.position.clone(), to: xyz(lat, lon, dist), start: performance.now(), done };
  }

  private pick(e: MouseEvent) {
    const r = this.renderer.domElement.getBoundingClientRect();
    const mx = e.clientX - r.left,
      my = e.clientY - r.top;
    const pos = this.points.geometry.getAttribute("position") as THREE.BufferAttribute;
    if (!pos) return;
    const v = new THREE.Vector3();
    const camDir = this.camera.position.clone().normalize();
    let best: { i: number; d: number } | null = null;
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i);
      // 地球の裏側の点は選ばない
      if (v.dot(camDir) < 0.15) continue;
      const p = v.clone().project(this.camera);
      const x = ((p.x + 1) / 2) * r.width,
        y = ((1 - p.y) / 2) * r.height;
      const d = Math.hypot(x - mx, y - my);
      if (d < 16 && (!best || d < best.d)) best = { i, d };
    }
    const p = best ? this.planes[best.i] : null;
    this.select(p?.icao24 ?? null);
    this.onPick(p);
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

  private last = 0;
  private frame() {
    if (!this.active) return;
    const n = performance.now();
    if (this.fly) {
      // 1.8 秒で動く（コマ数ではなく時間で。重い端末でも同じ速さに）
      const f = Math.min(1, (n - this.fly.start) / 1800);
      const e = f < 0.5 ? 2 * f * f : 1 - Math.pow(-2 * f + 2, 2) / 2;
      // 球の上をなめらかに回りながら、距離も変える
      const d = this.fly.from.length() + (this.fly.to.length() - this.fly.from.length()) * e;
      this.camera.position.copy(this.fly.from.clone().normalize().lerp(this.fly.to.clone().normalize(), e).normalize().multiplyScalar(d));
      this.camera.lookAt(0, 0, 0);
      if (f >= 1) {
        const done = this.fly.done;
        this.fly = null;
        done?.();
      }
    }
    // 位置の更新は 0.2 秒ごとで十分（飛行機は1秒に 0.25 km ほどしか進まない）
    if (n - this.last > 200) {
      this.place();
      this.last = n;
    }
    // 近づくほど点を小さく
    const dist = this.camera.position.length();
    (this.points.material as THREE.PointsMaterial).size = dist < 1.6 ? 6 : 4;
    this.controls.rotateSpeed = Math.min(0.5, (dist - 1) * 0.5);
    this.controls.update();
    // 地球の裏側にある空港の名前は出さない（文字は地球に隠れないので）
    const cam = this.camera.position.clone().normalize();
    for (const l of this.arcLabels) l.visible = l.position.clone().normalize().dot(cam) > 0.1;
    this.renderer.render(this.scene, this.camera);
    this.labels.render(this.scene, this.camera);
  }
}
