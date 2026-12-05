"""標高データと山頂を用意する（pnpm prepare-data）

1. 標高：Copernicus DEM GLO-90（90m、AWS のオープンデータ。Full, Free & Open のライセンス）の 1°×1° の区画を取り、
   北緯 34.5〜37°・東経 137.5〜140.5° を1枚につなぐ（3秒角 ≒ 90m）。
   画面で読める大きさにするため、2×2 の中でいちばん高い値を取って 6秒角（南北 185m・東西 150m）に縮める
   （平均にすると山頂が低くなり、稜線が下がるので、最大値にする）。海・データなしは 0 m
   → public/data/dem.bin.gz（int16・北から南へ1行ずつ）と public/data/dem.json（範囲・大きさ）
2. 山頂：OpenStreetMap の natural=peak / volcano（名前つき。Overpass API。ODbL）
   富士山の剣ヶ峰・白山岳のように、同じ山の中の峰が別々に入っているので、1.5 km 以内では「Wikidata があり、高い」ほうだけを残す
   → public/data/peaks.json
"""

from __future__ import annotations

import gzip
import json
import re
import time
import urllib.parse
import urllib.request
from pathlib import Path

import numpy as np
import tifffile

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
OUT = ROOT / "public" / "data"
UA = "advent-2026/mountain-name-finder (https://github.com/zzzzico12/claude)"

LAT0, LAT1, LON0, LON1 = 34.5, 37.0, 137.5, 140.5
SRC = 1200  # GLO-90 の 1°×1° は 1200×1200（北緯50度より南）
DOWN = 2  # 2×2 の最大値で縮める → 6秒角


def tile(lat: int, lon: int) -> np.ndarray | None:
    name = f"Copernicus_DSM_COG_30_N{lat:02d}_00_E{lon:03d}_00_DEM"
    p = DATA / "dem" / f"{name}.tif"
    if not p.exists():
        p.parent.mkdir(parents=True, exist_ok=True)
        req = urllib.request.Request(f"https://copernicus-dem-90m.s3.amazonaws.com/{name}/{name}.tif", headers={"User-Agent": UA})
        try:
            with urllib.request.urlopen(req, timeout=120) as r:
                p.write_bytes(r.read())
        except urllib.error.HTTPError as e:
            if e.code in (403, 404):  # 海だけの区画はない
                return None
            raise
    if p.read_bytes()[:4] not in (b"II*\x00", b"MM\x00*"):  # 前に保存したエラーページ
        p.unlink()
        return None
    a = tifffile.imread(p).astype(np.float32)
    if a.shape != (SRC, SRC):
        raise ValueError(f"{name}: {a.shape}")
    return a


def dem() -> None:
    rows = round((LAT1 - LAT0) * SRC)
    cols = round((LON1 - LON0) * SRC)
    grid = np.zeros((rows, cols), dtype=np.float32)
    for lat in range(int(np.floor(LAT0)), int(np.ceil(LAT1))):
        for lon in range(int(np.floor(LON0)), int(np.ceil(LON1))):
            a = tile(lat, lon)
            if a is None:
                continue
            # 区画の1行目は北端（lat+1）。区画の中で使う範囲を切り出して置く
            r0 = round((LAT1 - (lat + 1)) * SRC)
            c0 = round((lon - LON0) * SRC)
            sr0, sc0 = max(0, -r0), max(0, -c0)
            dr0, dc0 = max(0, r0), max(0, c0)
            h = min(SRC - sr0, rows - dr0)
            w = min(SRC - sc0, cols - dc0)
            if h > 0 and w > 0:
                grid[dr0 : dr0 + h, dc0 : dc0 + w] = a[sr0 : sr0 + h, sc0 : sc0 + w]
    grid[~np.isfinite(grid)] = 0
    grid = np.maximum(grid, 0)
    small = grid.reshape(rows // DOWN, DOWN, cols // DOWN, DOWN).max(axis=(1, 3))
    out = np.round(small).astype("<i2")
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / "dem.bin.gz").write_bytes(gzip.compress(out.tobytes(), 9))
    meta = {"lat0": LAT0, "lat1": LAT1, "lon0": LON0, "lon1": LON1, "rows": out.shape[0], "cols": out.shape[1], "step": 1 / (SRC / DOWN), "max": int(out.max())}
    (OUT / "dem.json").write_text(json.dumps(meta))
    print(f"標高：{out.shape[1]}×{out.shape[0]}（6秒角）、最高 {out.max()} m、{(OUT / 'dem.bin.gz').stat().st_size / 1e6:.1f}MB", flush=True)


def overpass() -> list[dict]:
    p = DATA / "peaks-osm.json"
    if not p.exists():
        q = f'[out:json][timeout:120];node["natural"~"^(peak|volcano)$"]["name"]({LAT0},{LON0},{LAT1},{LON1});out body;'
        for i in range(1, 5):
            try:
                req = urllib.request.Request("https://overpass-api.de/api/interpreter", data=urllib.parse.urlencode({"data": q}).encode(), headers={"User-Agent": UA})
                with urllib.request.urlopen(req, timeout=180) as r:
                    p.write_bytes(r.read())
                break
            except Exception as e:  # 混んでいるときは待って取り直す
                print(f"Overpass：{e}。{30 * i}秒待ちます", flush=True)
                time.sleep(30 * i)
    return json.loads(p.read_text())["elements"]


def ele(s: str | None) -> float | None:
    if not s:
        return None
    m = re.match(r"\s*([0-9]+(?:\.[0-9]+)?)", s.replace(",", "."))
    return float(m.group(1)) if m else None


def peaks() -> None:
    raw = []
    for n in overpass():
        t = n["tags"]
        e = ele(t.get("ele"))
        name = t.get("name:ja") or t.get("name")
        if e is None or e < 100 or not name:
            continue
        raw.append({"name": name, "en": t.get("name:en"), "lat": round(n["lat"], 5), "lon": round(n["lon"], 5), "ele": round(e), "wd": t.get("wikidata"), "id": n["id"]})
    # 同じ山の中の峰をまとめる：Wikidata があり、高いものを先に残し、1.5 km 以内のものは捨てる
    raw.sort(key=lambda p: (p["wd"] is None, -p["ele"]))
    kept: list[dict] = []
    for p in raw:
        near = any(abs(p["lat"] - k["lat"]) < 0.014 and abs(p["lon"] - k["lon"]) < 0.017 and ((p["lat"] - k["lat"]) * 111) ** 2 + ((p["lon"] - k["lon"]) * 90) ** 2 < 1.5**2 for k in kept)
        if not near:
            kept.append(p)
    kept.sort(key=lambda p: -p["ele"])
    (OUT / "peaks.json").write_text(json.dumps(kept, ensure_ascii=False, separators=(",", ":")))
    print(f"山頂：{len(kept):,}（元 {len(raw):,}、Wikidata つき {sum(1 for p in kept if p['wd']):,}）", flush=True)


if __name__ == "__main__":
    dem()
    peaks()
