// 昔の写真を地図に重ねる
//
// - Wikimedia Commons（パブリックドメイン）：小さな写真を撮影地点に貼る。押すと大きく。人が近づくと自動で開く（1 枚 1 回）
// - OldNYC（NYPL の写真に撮影地点を付けたもの）：NYPL が著作権を持つ写真が多いので、画像は出さず、カメラの印とリンクだけ
// 地図は人の向きに合わせて回るので、写真の札は #map の --hd（向き）で逆に回して、まっすぐに見せる
import L from "leaflet";

export interface CommonsPhoto {
  id: number;
  title: string;
  desc: string;
  year: number;
  date: string;
  artist: string;
  license: string;
  lat: number;
  lon: number;
  thumb: string;
  tw: number;
  th: number;
  page: string;
}
export interface OldNycPoint {
  lat: number;
  lon: number;
  /** [NYPL の画像 id, 題名, 年, NYPL のページの id] */
  photos: [string, string, number | null, string][];
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export class PhotoLayer {
  private commons: CommonsPhoto[] = [];
  private oldnyc: OldNycPoint[] = [];
  private group = L.layerGroup();
  private shownCommons = new Map<number, L.Marker>();
  private shownOld = new Map<string, L.CircleMarker>();
  private opened = new Set<number>();
  on = true;

  constructor(
    private map: L.Map,
    private card: HTMLElement,
  ) {
    this.group.addTo(map);
    card.addEventListener("click", (e) => {
      if ((e.target as Element).closest(".card-close")) this.close();
    });
  }

  async load() {
    const [c, o] = await Promise.all([fetch("/data/photos-commons.json").then((r) => r.json()), fetch("/data/photos-oldnyc.json").then((r) => r.json())]);
    this.commons = c;
    this.oldnyc = o;
    this.refresh();
  }

  setOn(on: boolean) {
    this.on = on;
    if (!on) {
      this.group.clearLayers();
      this.shownCommons.clear();
      this.shownOld.clear();
      this.close();
    } else this.refresh();
  }

  /** 見えている範囲の写真だけを地図に置く */
  refresh() {
    if (!this.on) return;
    const b = this.map.getBounds().pad(0.1);
    const z = this.map.getZoom();
    // Commons：ズーム 15 から
    const wantC = new Set(z >= 15 ? this.commons.filter((p) => b.contains([p.lat, p.lon])).map((p) => p.id) : []);
    for (const [id, m] of this.shownCommons)
      if (!wantC.has(id)) {
        this.group.removeLayer(m);
        this.shownCommons.delete(id);
      }
    for (const p of this.commons) {
      if (!wantC.has(p.id) || this.shownCommons.has(p.id)) continue;
      const m = L.marker([p.lat, p.lon], {
        keyboard: false,
        zIndexOffset: 500,
        icon: L.divIcon({
          className: "photo-pin",
          html: `<button type="button" class="ph" aria-label="${esc(p.title)}（${p.year} 年）"><img src="${esc(p.thumb)}" alt="" loading="lazy" /><span>${p.year}</span></button>`,
          iconSize: [0, 0],
        }),
      });
      m.on("click", () => this.openCommons(p));
      m.addTo(this.group);
      this.shownCommons.set(p.id, m);
    }
    // OldNYC：ズーム 16 から（数が多いので）
    const wantO = new Set(z >= 16 ? this.oldnyc.filter((p) => b.contains([p.lat, p.lon])).map((p) => `${p.lat},${p.lon}`) : []);
    for (const [k, m] of this.shownOld)
      if (!wantO.has(k)) {
        this.group.removeLayer(m);
        this.shownOld.delete(k);
      }
    for (const p of this.oldnyc) {
      const k = `${p.lat},${p.lon}`;
      if (!wantO.has(k) || this.shownOld.has(k)) continue;
      const m = L.circleMarker([p.lat, p.lon], {
        radius: Math.min(11, 4 + Math.sqrt(p.photos.length) * 1.4),
        color: "#f7f0de",
        weight: 1.5,
        fillColor: "#2f5d86",
        fillOpacity: 0.85,
      });
      m.on("click", () => this.openOld(p));
      m.addTo(this.group);
      this.shownOld.set(k, m);
    }
  }

  /** 人が近づいたら開く（40 m 以内、1 枚 1 回） */
  near(here: L.LatLng) {
    if (!this.on || this.card.dataset.open === "1") return;
    for (const p of this.shownCommons.keys()) {
      const ph = this.commons.find((x) => x.id === p)!;
      if (!this.opened.has(ph.id) && here.distanceTo([ph.lat, ph.lon]) < 40) {
        this.openCommons(ph);
        return;
      }
    }
  }

  private openCommons(p: CommonsPhoto) {
    this.opened.add(p.id);
    this.card.dataset.open = "1";
    this.card.hidden = false;
    this.card.innerHTML = `
      <button type="button" class="card-close" aria-label="閉じる">×</button>
      <div class="card-photo"><img src="${esc(p.thumb)}" alt="${esc(p.title)}" /></div>
      <div class="card-text">
        <p class="card-year">${p.year} 年${p.date && !p.date.startsWith(String(p.year)) ? `<small>（${esc(p.date)}）</small>` : ""}</p>
        <h3>${esc(p.title)}</h3>
        ${p.desc && p.desc !== p.title ? `<p class="card-desc" lang="en">${esc(p.desc.slice(0, 180))}${p.desc.length > 180 ? "…" : ""}</p>` : ""}
        <p class="card-credit">${esc(p.artist || "作者不明")}・${esc(p.license)}・<a href="${esc(p.page)}" target="_blank" rel="noopener">Wikimedia Commons</a></p>
      </div>`;
  }

  private openOld(p: OldNycPoint) {
    this.card.dataset.open = "1";
    this.card.hidden = false;
    const items = [...p.photos].sort((a, b) => (a[2] ?? 9999) - (b[2] ?? 9999));
    this.card.innerHTML = `
      <button type="button" class="card-close" aria-label="閉じる">×</button>
      <div class="card-text wide">
        <p class="card-year">この場所の昔の写真 ${items.length} 枚</p>
        <ul class="old-list">${items
          .slice(0, 12)
          .map(
            ([, title, year, page]) =>
              `<li><span class="y">${year ?? "年不明"}</span> <a href="https://digitalcollections.nypl.org/items/${esc(page)}" target="_blank" rel="noopener">${esc(title || "（題名なし）")}</a></li>`,
          )
          .join("")}</ul>
        ${items.length > 12 ? `<p class="card-credit">ほか ${items.length - 12} 枚</p>` : ""}
        <p class="card-credit">写真：The New York Public Library（多くは NYPL が著作権を持つので、ここには画像を出さず NYPL のページへのリンクだけ）・撮影地点：<a href="https://www.oldnyc.org/" target="_blank" rel="noopener">OldNYC</a></p>
      </div>`;
  }

  close() {
    this.card.dataset.open = "0";
    this.card.hidden = true;
    this.card.innerHTML = "";
  }
}
