// 立体で見る（three.js）
//
// - 地面：古地図（地図帳の 1 枚ずつ）。マスクの形を三角形に分け、頂点を「画素 → 位置合わせの 1 次式 → 緯度経度 → 中心からの m」に置く
//   画像は NYPL の IIIF から直接（幅 2048 画素まで）
// - 今の建物：NYC の建物の外形（NYC Open Data、高さ・建った年つき）を、ブラウザから直接取って高さで立てる
//   地図の年より前に建った建物＝「この古地図の頃からある建物」はれんが色、あとの建物は白い半透明
// - 昔の建物：古地図の建物の形（NYPL Building Inspector）と、地図帳から AI が読んだ階数（public/data/old-buildings.json）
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
  /** [経度, 緯度] の外形 */
  ring: [number, number][];
  stories: number | null;
  basement?: boolean;
  material?: string;
  year: number;
}

const FT = 0.3048;
/** 1 階の高さ（m）。昔の建物の階数から高さにする目安 */
export const STORY_M = 3.6;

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

  constructor(private el: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.renderer.setClearColor(0xe9dfc8);
    el.append(this.renderer.domElement);
    this.camera = new THREE.PerspectiveCamera(45, 1, 1, 6000);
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
    this.scene.fog = new THREE.Fog(0xe9dfc8, 900, 2600);
    new ResizeObserver(() => this.resize()).observe(el);
    this.resize();
    const loop = () => {
      if (this.disposed) return;
      this.controls.update();
      this.renderer.render(this.scene, this.camera);
      this.raf = requestAnimationFrame(loop);
    };
    loop();
  }

  private resize() {
    const w = this.el.clientWidth,
      h = this.el.clientHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  /** 緯度経度 → 中心からの m（x：東、z：南） */
  private xz([lon, lat]: [number, number]): [number, number] {
    const k = 111_320;
    return [(lon - this.lon0) * k * Math.cos((this.lat0 * Math.PI) / 180), -(lat - this.lat0) * 110_574];
  }

  setCenter(lat: number, lon: number) {
    this.lat0 = lat;
    this.lon0 = lon;
    for (const g of [this.ground, this.now, this.old]) clear(g);
  }

  /** 古地図を地面に敷く（新しい版ほど上） */
  setGround(sheets: SheetLike[]) {
    clear(this.ground);
    [...sheets]
      .sort((a, b) => a.year - b.year)
      .forEach((s, i) => {
        const gcps: Gcp[] = s.map.gcps.map((g) => ({ px: g.resource, geo: g.geo }));
        const t = fitAffine(gcps);
        if (!t) return;
        const { width: W, height: H, id } = s.map.resource;
        const shape = new THREE.Shape(s.map.resourceMask.map(([x, y]) => new THREE.Vector2(x, y)));
        const geo = new THREE.ShapeGeometry(shape);
        const pos = geo.attributes.position;
        const uv = new Float32Array(pos.count * 2);
        for (let k = 0; k < pos.count; k++) {
          const px: [number, number] = [pos.getX(k), pos.getY(k)];
          const [x, z] = this.xz(applyAffine(t, px));
          pos.setXYZ(k, x, 0.02 * i, z);
          uv[2 * k] = px[0] / W;
          uv[2 * k + 1] = 1 - px[1] / H;
        }
        geo.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
        geo.computeVertexNormals();
        const mat = new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -i, polygonOffsetUnits: -i });
        // 画像は地図の大きさに応じて（長い辺 2048 画素まで）
        const size = W >= H ? `${Math.min(2048, W)},` : `,${Math.min(2048, H)}`;
        this.loader.load(`${id}/full/${size}/0/default.jpg`, (tex) => {
          tex.colorSpace = THREE.SRGBColorSpace;
          tex.anisotropy = this.renderer.capabilities.getMaxAnisotropy();
          mat.map = tex;
          mat.needsUpdate = true;
        });
        const mesh = new THREE.Mesh(geo, mat);
        mesh.renderOrder = i;
        this.ground.add(mesh);
      });
  }

  /** 今の建物（NYC Open Data）。地図の年より前に建ったものはれんが色 */
  setNow(features: NowBuilding[], mapYear: number, visible: boolean) {
    clear(this.now);
    const oldMat = new THREE.MeshLambertMaterial({ color: 0xb5573a });
    const newMat = new THREE.MeshLambertMaterial({ color: 0xffffff, transparent: true, opacity: 0.35, depthWrite: false });
    for (const f of features) {
      const h = f.heightFt * FT;
      if (!(h > 0)) continue;
      const before = f.year != null && f.year > 0 && f.year <= mapYear;
      for (const ring of f.rings) {
        const mesh = this.extrude(ring, h, before ? oldMat : newMat);
        if (mesh) {
          mesh.userData = f;
          this.now.add(mesh);
        }
      }
    }
    this.now.visible = visible;
  }

  setOld(buildings: OldBuilding[], visible: boolean) {
    clear(this.old);
    const mats: Record<string, THREE.Material> = {
      brick: new THREE.MeshLambertMaterial({ color: 0xd98b7a }),
      frame: new THREE.MeshLambertMaterial({ color: 0xe8c66a }),
      stone: new THREE.MeshLambertMaterial({ color: 0x8fb3c9 }),
      unknown: new THREE.MeshLambertMaterial({ color: 0xbfb4a0, transparent: true, opacity: 0.6 }),
    };
    for (const b of buildings) {
      const h = b.stories != null ? b.stories * STORY_M : 1.5;
      const mesh = this.extrude(b.ring, h, b.stories == null ? mats.unknown : (mats[b.material ?? "brick"] ?? mats.brick));
      if (mesh) this.old.add(mesh);
    }
    this.old.visible = visible;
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
    const shape = new THREE.Shape(pts);
    const geo = new THREE.ExtrudeGeometry(shape, { depth: h, bevelEnabled: false });
    geo.rotateX(-Math.PI / 2);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.y = 0.3;
    return mesh;
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    for (const g of [this.ground, this.now, this.old]) clear(g);
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}

function clear(g: THREE.Group) {
  for (const c of [...g.children]) {
    g.remove(c);
    const m = c as THREE.Mesh;
    m.geometry?.dispose();
    const mat = m.material as THREE.MeshBasicMaterial | undefined;
    mat?.map?.dispose();
    mat?.dispose();
  }
}

export interface NowBuilding {
  rings: [number, number][][];
  heightFt: number;
  year: number | null;
  bin: string;
  bbl: string;
}

/** NYC の建物の外形（中心から r m 以内）。NYC Open Data（Socrata）をブラウザから直接 */
export async function fetchNowBuildings(lat: number, lon: number, r = 350): Promise<NowBuilding[]> {
  const q = new URLSearchParams({
    $where: `within_circle(the_geom, ${lat.toFixed(6)}, ${lon.toFixed(6)}, ${r})`,
    $select: "the_geom,height_roof,construction_year,bin,mappluto_bbl",
    $limit: "5000",
  });
  const res = await fetch(`https://data.cityofnewyork.us/resource/5zhs-2jue.json?${q}`);
  if (!res.ok) throw new Error(`NYC Open Data ${res.status}`);
  const rows = (await res.json()) as { the_geom?: { type: string; coordinates: number[][][][] | number[][][] }; height_roof?: string; construction_year?: string; bin?: string; mappluto_bbl?: string }[];
  return rows.flatMap((r) => {
    if (!r.the_geom) return [];
    const polys = (r.the_geom.type === "MultiPolygon" ? r.the_geom.coordinates : [r.the_geom.coordinates]) as number[][][][];
    return [
      {
        rings: polys.map((p) => p[0] as [number, number][]),
        heightFt: Number(r.height_roof ?? 0),
        year: r.construction_year ? Number(r.construction_year) : null,
        bin: r.bin ?? "",
        bbl: r.mappluto_bbl ?? "",
      },
    ];
  });
}
