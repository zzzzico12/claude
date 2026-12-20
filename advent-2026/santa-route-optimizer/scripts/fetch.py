"""Day25 のデータ：世界の人口のマス目から、サンタが寄る地点を作る。

1. GHSL の人口（GHS-POP R2023A、2025 年、30 秒角）を 0.5 度のマス目に足し合わせる
2. 0.5 度のマス目ごとに国を決め（Natural Earth の国境）、国の 0〜14 歳の割合（国連 WPP、世界銀行の API）をかけて子どもの数にする
3. 2 度のマス目にまとめて 1 地点にする。位置は人口の重心（海の上に置かないため）。子どもの少ない地点は、近くの地点にまとめる
4. タイムゾーン（timezonefinder）から、配ってよい時間（現地の 12/24 22:00〜12/25 6:00）を UTC で出す
5. 地点の名前：マス目のいちばん大きい都市（Natural Earth の都市。日本語名があればそれ）。マス目に都市がなければ 150 km 以内のいちばん近い都市。どちらも、その地点の国の都市から選ぶ

使い方：uv run python scripts/fetch.py [--quick]   → public/data/stops.json
--quick は、GHSL の代わりに Natural Earth の都市の人口を使う仮のデータ（画面と経路を先に作るため。公開には使わない）
元のファイルは data/raw（Git 管理外）。GHSL は 484 MB なので、足し合わせたもの（data/raw/pop_05deg.npy）を残せば、元の zip は消してよい
"""

import json
import math
import time
import urllib.request
from datetime import datetime, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

import numpy as np
from shapely import STRtree
from shapely.geometry import Point, shape
from timezonefinder import TimezoneFinder

ROOT = Path(__file__).resolve().parent.parent
RAW = ROOT / "data" / "raw"
OUT = ROOT / "public" / "data"
UA = "advent-2026/santa-route-optimizer (https://github.com/zzzzico12/claude)"

GHSL_ZIP = RAW / "GHS_POP_E2025_30ss.zip"
POP05 = RAW / "pop_05deg.npy"  # 0.5 度のマス目の人口（360 行 × 720 列。行 0 が北緯 90〜89.5 度）
NE_BASE = "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/"
WB_URL = "https://api.worldbank.org/v2/country/all/indicator/SP.POP.0014.TO.ZS?format=json&date=2019:2024&per_page=20000"

# Natural Earth と世界銀行で国コードが違うもの
WB_ISO = {"KOS": "XKX"}

YEAR = 2026
STOP_DEG = 2.0  # 1 地点にまとめるマス目の大きさ（度）
TARGET_STOPS = 2000  # 地点の数のめやす（これより子どもの少ない地点は、近くの地点にまとめる）
EPOCH = datetime(YEAR, 12, 24, tzinfo=timezone.utc)  # 時間は 12/24 0:00 UTC からの分


def get(url: str, path: Path) -> Path:
    """取得してキャッシュする（あれば取り直さない）"""
    if path.exists():
        return path
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=120) as r:
        path.write_bytes(r.read())
    time.sleep(2)
    return path


def aggregate_ghsl() -> np.ndarray:
    """GHSL の 30 秒角の人口を、0.5 度のマス目（60×60 画素）に足し合わせる"""
    if POP05.exists():
        return np.load(POP05)
    import rasterio

    with rasterio.open(f"/vsizip/{GHSL_ZIP}/GHS_POP_E2025_GLOBE_R2023A_4326_30ss_V1_0.tif") as src:
        print(f"  GHSL {src.width}×{src.height} 画素・左上 {src.transform.c:.3f}, {src.transform.f:.3f}・nodata {src.nodata}", flush=True)
        t = src.transform
        px = t.a  # 1 画素の度（30 秒角 = 1/120 度）
        k = round(0.5 / px)
        assert abs(k * px - 0.5) < 1e-5, px  # 画素の大きさはファイルの中で 0.0083333333 のように丸めてある
        out = np.zeros((360, 720), dtype=np.float64)
        # ファイルの範囲（GHSL は南極を含まない）。行・列をマス目の位置に合わせる
        row0 = round((90 - t.f) / 0.5)
        col0 = round((t.c + 180) / 0.5)
        nodata = src.nodata
        for r in range(src.height // k):
            win = rasterio.windows.Window(0, r * k, src.width, k)
            a = src.read(1, window=win).astype(np.float64)
            if nodata is not None:
                a[a == nodata] = 0
            a[a < 0] = 0
            w = (a.shape[1] // k) * k
            s = a[:, :w].reshape(k, w // k, k).sum(axis=(0, 2))
            out[row0 + r, col0 : col0 + len(s)] += s
            if r % 20 == 0:
                print(f"  GHSL {r}/{src.height // k} 行", flush=True)
    np.save(POP05, out)
    return out


def quick_pop() -> np.ndarray:
    """仮の人口（--quick）：GHSL を取得し終わる前に画面と経路を作るため、Natural Earth の都市の人口（POP_MAX）を 0.5 度のマス目に置く"""
    places = json.loads(get(NE_BASE + "ne_10m_populated_places.geojson", RAW / "ne_10m_populated_places.geojson").read_text())["features"]
    out = np.zeros((360, 720), dtype=np.float64)
    for f in places:
        lo, la = f["geometry"]["coordinates"][:2]
        r = min(359, int((90 - la) / 0.5))
        c = min(719, int((lo + 180) / 0.5))
        out[r, c] += f["properties"].get("POP_MAX") or 0
    return out


def child_share() -> tuple[dict[str, float], float]:
    """国ごとの 0〜14 歳の割合（%）。いちばん新しい年の値。世界の値も返す（データのない国に使う）"""
    data = json.loads(get(WB_URL, RAW / "wb_pop0014.json").read_text())[1]
    best: dict[str, tuple[int, float]] = {}
    for d in data:
        if d["value"] is None:
            continue
        iso = d["countryiso3code"]
        y = int(d["date"])
        if iso and (iso not in best or y > best[iso][0]):
            best[iso] = (y, float(d["value"]))
    share = {k: v[1] for k, v in best.items()}
    return share, share["WLD"]


def main() -> None:
    import sys

    quick = "--quick" in sys.argv
    RAW.mkdir(parents=True, exist_ok=True)
    OUT.mkdir(parents=True, exist_ok=True)
    pop = quick_pop() if quick else aggregate_ghsl()
    print(f"人口の合計 {pop.sum() / 1e9:.2f} 十億人", flush=True)

    # 国境
    countries = json.loads(get(NE_BASE + "ne_50m_admin_0_countries.geojson", RAW / "ne_50m_admin_0_countries.geojson").read_text())["features"]
    geoms = [shape(f["geometry"]) for f in countries]
    tree = STRtree(geoms)

    def iso3(f: dict) -> str:
        p = f["properties"]
        for k in ("ISO_A3", "ISO_A3_EH", "ADM0_A3"):
            v = p.get(k)
            if v and v != "-99":
                return WB_ISO.get(v, v)
        return ""

    share, world = child_share()
    no_share: set[str] = set()

    # 0.5 度のマス目ごとに国と子どもの数
    rows, cols = np.nonzero(pop > 0)
    sub = []  # (lat, lon, pop, children, country index)
    for r, c in zip(rows, cols):
        lat = 90 - (r + 0.5) * 0.5
        lon = -180 + (c + 0.5) * 0.5
        p = float(pop[r, c])
        pt = Point(lon, lat)
        idx = tree.query(pt, predicate="intersects")
        if len(idx) == 0:
            # 海岸のマス目は中心が海に出ることがある。いちばん近い国にする
            idx = [tree.nearest(pt)]
        ci = int(idx[0])
        iso = iso3(countries[ci])
        s = share.get(iso)
        if s is None:
            no_share.add(countries[ci]["properties"]["NAME"])
            s = world
        sub.append((lat, lon, p, p * s / 100, ci))
    print(f"人のいる 0.5 度のマス目 {len(sub)}・子どもの割合がない国（世界の値 {world:.1f}% を使う）：{sorted(no_share)}", flush=True)

    # 2 度のマス目にまとめる
    cells: dict[tuple[int, int], list] = {}
    for s in sub:
        key = (int((90 - s[0]) // STOP_DEG), int((s[1] + 180) // STOP_DEG))
        cells.setdefault(key, []).append(s)
    stops = []
    for key, ss in cells.items():
        p = sum(x[2] for x in ss)
        ch = sum(x[3] for x in ss)
        # 位置は人口の重心（経度は 2 度のマス目の中なので、日付変更線をまたがない）
        lat = sum(x[0] * x[2] for x in ss) / p
        lon = sum(x[1] * x[2] for x in ss) / p
        by_c: dict[int, float] = {}
        for x in ss:
            by_c[x[4]] = by_c.get(x[4], 0) + x[3]
        ci = max(by_c, key=by_c.get)
        # その国でいちばん人の多い 0.5 度のマス目（重心が海に落ちたとき、タイムゾーンをここで引く）
        hv = max((x for x in ss if x[4] == ci), key=lambda x: x[2])
        stops.append({"key": key, "lat": lat, "lon": lon, "pop": p, "children": ch, "country": ci, "heavy": (hv[0], hv[1])})
    stops.sort(key=lambda s: -s["children"])
    print(f"2 度のマス目 {len(stops)}", flush=True)

    # 子どもの少ない地点は、いちばん近い地点にまとめる（数を TARGET_STOPS にする）
    keep, small = stops[:TARGET_STOPS], stops[TARGET_STOPS:]
    kp = np.radians([[s["lat"], s["lon"]] for s in keep])
    merged = 0
    for s in small:
        la, lo = math.radians(s["lat"]), math.radians(s["lon"])
        d = np.arccos(np.clip(np.sin(la) * np.sin(kp[:, 0]) + np.cos(la) * np.cos(kp[:, 0]) * np.cos(lo - kp[:, 1]), -1, 1))
        k = keep[int(np.argmin(d))]
        k["pop"] += s["pop"]
        k["children"] += s["children"]
        k.setdefault("merged", 0)
        k["merged"] += 1
        merged += 1
    print(f"地点 {len(keep)}（まとめたマス目 {merged}・まとめた子ども {sum(s['children'] for s in small) / 1e6:.2f} 百万人）", flush=True)

    # 都市の名前
    places = json.loads(get(NE_BASE + "ne_10m_populated_places.geojson", RAW / "ne_10m_populated_places.geojson").read_text())["features"]
    # 地点の名前は、その地点の国の都市から選ぶ（国境をまたぐマス目で「タンザニアのモンバサ」のようにならないように）
    by_cell: dict[tuple[tuple[int, int], str], dict] = {}
    for f in places:
        lo, la = f["geometry"]["coordinates"][:2]
        key = ((int((90 - la) // STOP_DEG), int((lo + 180) // STOP_DEG)), f["properties"].get("ADM0_A3") or "")
        pm = f["properties"].get("POP_MAX") or 0
        if key not in by_cell or pm > (by_cell[key]["properties"].get("POP_MAX") or 0):
            by_cell[key] = f

    # マス目の中に都市がなければ、150 km 以内でいちばん近い都市の名前にする（なければ国の名前で呼ぶ）
    pl_lat = np.radians([f["geometry"]["coordinates"][1] for f in places])
    pl_lon = np.radians([f["geometry"]["coordinates"][0] for f in places])
    pl_adm = np.array([f["properties"].get("ADM0_A3") or "" for f in places])

    def nearest_place(lat: float, lon: float, adm: str) -> dict | None:
        la, lo = math.radians(lat), math.radians(lon)
        d = 6371 * np.arccos(np.clip(np.sin(la) * np.sin(pl_lat) + np.cos(la) * np.cos(pl_lat) * np.cos(lo - pl_lon), -1, 1))
        d = np.where(pl_adm == adm, d, np.inf)
        j = int(np.argmin(d))
        return places[j] if d[j] <= 150 else None

    tf = TimezoneFinder()
    out = []
    for i, s in enumerate(sorted(keep, key=lambda s: s["lon"])):
        cp = countries[s["country"]]["properties"]
        adm = cp.get("ADM0_A3") or ""
        pl = by_cell.get((s["key"], adm)) or nearest_place(s["lat"], s["lon"], adm)
        name = (pl["properties"].get("NAME_JA") or pl["properties"].get("NAME")) if pl else None
        # タイムゾーンは、その地点の国でいちばん人の多い 0.5 度のマス目の中心で、陸の上で引く
        # - 人口の重心で引くと、国境のマス目で隣の国のタイムゾーンになる（「ブラジル」の地点がボリビアの時刻）
        # - 海で引くと、島と島のあいだの重心が海のタイムゾーンになる（カナリア諸島が「UTC-1」）
        hv = s["heavy"]
        tz = tf.timezone_at_land(lng=hv[1], lat=hv[0]) or tf.timezone_at_land(lng=s["lon"], lat=s["lat"]) or tf.timezone_at(lng=s["lon"], lat=s["lat"])
        z = ZoneInfo(tz)
        open_ = datetime(YEAR, 12, 24, 22, tzinfo=z)
        close = datetime(YEAR, 12, 25, 6, tzinfo=z)
        out.append(
            {
                "id": i,
                "lat": round(s["lat"], 3),
                "lon": round(s["lon"], 3),
                "pop": round(s["pop"]),
                "children": round(s["children"]),
                "iso3": iso3(countries[s["country"]]),
                "country": cp.get("NAME_JA") or cp.get("NAME"),
                "name": name,
                "tz": tz,
                "utcOffset": open_.utcoffset().total_seconds() / 3600,
                # 配ってよい時間（12/24 0:00 UTC からの分）
                "open": round((open_ - EPOCH).total_seconds() / 60),
                "close": round((close - EPOCH).total_seconds() / 60),
                "merged": s.get("merged", 0),
            }
        )
    meta = {
        "year": YEAR,
        "epoch": EPOCH.isoformat(),
        "stopDeg": STOP_DEG,
        "children": sum(s["children"] for s in out),
        "population": sum(s["pop"] for s in out),
        "worldChildShare": world,
        "noShareCountries": sorted(no_share),
        "fetched": datetime.now(timezone.utc).strftime("%Y-%m-%d"),
        "population_source": "仮（Natural Earth の都市の人口）" if quick else "GHSL GHS-POP R2023A 2025",
    }
    (OUT / "stops.json").write_text(json.dumps({"meta": meta, "stops": out}, ensure_ascii=False, separators=(",", ":")))
    print(f"→ public/data/stops.json：地点 {len(out)}・子ども {meta['children'] / 1e9:.2f} 十億人・人口 {meta['population'] / 1e9:.2f} 十億人", flush=True)


if __name__ == "__main__":
    main()
