"""評価用（見える場所マップ）：山が写った写真の撮影地点と、「富士見」の付く場所を集める（pnpm eval-views）

1. Wikimedia Commons の写真のうち、構造化データに「写っているもの（P180）＝ 山」と「撮影地点（P1259）」があるものの、撮影地点だけを集める
   （画像は取らない）。山は public/data/peaks.json の Wikidata のある山（標高の高い順に 150）。1つの山あたり最大 500 枚
2. OpenStreetMap で、名前に「富士見」が付く場所（駅・坂・道・公園・町名など）と、くらべるための「名前の付いた地名（place=*）」
3. 富士山は、Commons の分類「Views of Mount Fuji by prefecture」「from lakes」「from mountains」「from Tokyo Bay」の下（市町村ごとの分類まで）にある、
   撮影地点の位置情報（カメラの位置）がある写真も集める（空撮・衛星写真・乗り物からは除く）→ data/views-fuji-cat.json
4. data/views.json・data/fujimi.json に書く。範囲は標高データと同じ（北緯 34.5〜37°・東経 137.5〜140.5°）
"""

from __future__ import annotations

import json
import time
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
UA = "advent-2026/mountain-name-finder (https://github.com/zzzzico12/claude)"
API = "https://commons.wikimedia.org/w/api.php"
OVERPASS = ["https://overpass-api.de/api/interpreter", "https://overpass.kumi.systems/api/interpreter"]
TOP = 150
MAX_PER = 500
LAT0, LAT1, LON0, LON1 = 34.5, 37.0, 137.5, 140.5


def get(params: dict) -> dict:
    url = API + "?" + urllib.parse.urlencode({**params, "format": "json", "formatversion": "2"})
    for i in range(4):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": UA}), timeout=60) as r:
                return json.loads(r.read())
        except Exception as e:  # noqa: BLE001
            print(f"  取り直し（{e}）", flush=True)
            time.sleep(5 * (i + 1))
    raise RuntimeError(url)


def overpass(q: str) -> list[dict]:
    for i in range(6):
        url = OVERPASS[i % len(OVERPASS)]
        try:
            req = urllib.request.Request(url, data=urllib.parse.urlencode({"data": q}).encode(), headers={"User-Agent": UA})
            with urllib.request.urlopen(req, timeout=300) as r:
                return json.loads(r.read())["elements"]
        except Exception as e:  # noqa: BLE001
            print(f"  Overpass 取り直し（{url}：{e}）", flush=True)
            time.sleep(20 * (i + 1))
    raise RuntimeError("Overpass")


def views() -> None:
    peaks = json.loads((ROOT / "public" / "data" / "peaks.json").read_text())
    targets = [p for p in peaks if p.get("wd")][:TOP]
    out_path = DATA / "views.json"
    out: dict[str, dict] = {}
    if out_path.exists():
        out = {x["title"]: x for x in json.loads(out_path.read_text())}
    done = {x["wd"] for x in out.values()}
    for pk in targets:
        if pk["wd"] in done:
            continue
        titles: list[tuple[str, int]] = []
        offset = 0
        while offset < MAX_PER:
            res = get({"action": "query", "list": "search", "srnamespace": 6, "srlimit": 50, "sroffset": offset, "srsearch": f"haswbstatement:P180={pk['wd']} haswbstatement:P1259"})
            hits = res["query"]["search"]
            titles += [(h["title"], h["pageid"]) for h in hits]
            if "continue" not in res:
                break
            offset = res["continue"]["sroffset"]
        n = 0
        for k in range(0, len(titles), 50):
            batch = titles[k : k + 50]
            ents = get({"action": "wbgetentities", "ids": "|".join(f"M{pid}" for _, pid in batch), "props": "claims"})["entities"]
            for title, pid in batch:
                st = ents.get(f"M{pid}", {}).get("statements", {})
                try:
                    v = st["P1259"][0]["mainsnak"]["datavalue"]["value"]
                except (KeyError, IndexError, TypeError):
                    continue
                lat, lon = v["latitude"], v["longitude"]
                if not (LAT0 < lat < LAT1 and LON0 < lon < LON1):
                    continue
                out[title] = {"title": title, "wd": pk["wd"], "name": pk["name"], "view": [lat, lon]}
                n += 1
            time.sleep(0.5)
        print(f"{pk['name']}（{pk['wd']}）：写真 {len(titles)}、範囲の中の撮影地点 {n}", flush=True)
        out_path.write_text(json.dumps(list(out.values()), ensure_ascii=False))
    print(f"合わせて {len(out)} 枚 → data/views.json", flush=True)


def fujimi() -> None:
    bbox = f"{LAT0},{LON0},{LAT1},{LON1}"
    q1 = f'[out:json][timeout:240];(node["name"~"富士見"]({bbox});way["name"~"富士見"]({bbox}););out center tags;'
    q2 = f'[out:json][timeout:240];node["place"~"^(city|town|village|suburb|quarter|neighbourhood|hamlet)$"]["name"]({bbox});out;'

    def pts(els: list[dict]) -> list[dict]:
        out = []
        for e in els:
            c = e.get("center") or e
            if "lat" not in c:
                continue
            t = e.get("tags", {})
            out.append({"name": t.get("name"), "kind": next((f"{k}={t[k]}" for k in ("railway", "highway", "leisure", "place", "amenity", "tourism", "natural") if k in t), "other"), "lat": c["lat"], "lon": c["lon"]})
        return out

    fj = pts(overpass(q1))
    print(f"「富士見」の付く場所：{len(fj)}", flush=True)
    time.sleep(10)
    pl = pts(overpass(q2))
    print(f"くらべる地名（place=*）：{len(pl)}", flush=True)
    (DATA / "fujimi.json").write_text(json.dumps({"fujimi": fj, "places": pl}, ensure_ascii=False))


FUJI_ROOTS = ["Category:Views of Mount Fuji by prefecture", "Category:Views of Mount Fuji from lakes", "Category:Views of Mount Fuji from mountains", "Category:Views of Mount Fuji from Tokyo Bay"]
SKIP = ("aerial", "satellite", "vehicle", "airplane", "aircraft", "shinkansen", "train", "space")


def fuji_categories() -> None:
    seen_cat: set[str] = set()
    out: dict[str, dict] = {}
    queue = [(c, 0) for c in FUJI_ROOTS]
    while queue:
        cat, depth = queue.pop(0)
        if cat in seen_cat or any(w in cat.lower() for w in SKIP):
            continue
        seen_cat.add(cat)
        # 下の分類
        if depth < 4:
            cont: dict = {}
            while True:
                r = get({"action": "query", "list": "categorymembers", "cmtitle": cat, "cmtype": "subcat", "cmlimit": 500, **cont})
                queue += [(m["title"], depth + 1) for m in r["query"]["categorymembers"]]
                if "continue" not in r:
                    break
                cont = r["continue"]
        # 写真と、撮影地点（カメラの位置＝主の座標）
        cont = {}
        n = 0
        while True:
            r = get({"action": "query", "generator": "categorymembers", "gcmtitle": cat, "gcmtype": "file", "gcmlimit": 500, "prop": "coordinates", "coprimary": "primary", "colimit": 500, **cont})
            for pg in (r.get("query", {}).get("pages") or []):
                c = (pg.get("coordinates") or [None])[0]
                if not c:
                    continue
                lat, lon = c["lat"], c["lon"]
                if LAT0 < lat < LAT1 and LON0 < lon < LON1:
                    out[pg["title"]] = {"title": pg["title"], "wd": "Q39231", "name": "富士山", "view": [lat, lon], "category": cat}
                    n += 1
            if "continue" not in r:
                break
            cont = r["continue"]
        if n:
            print(f"  {cat}：{n}", flush=True)
        time.sleep(0.3)
    (DATA / "views-fuji-cat.json").write_text(json.dumps(list(out.values()), ensure_ascii=False))
    print(f"富士山の眺めの分類：分類 {len(seen_cat)}、撮影地点のある写真 {len(out)} → data/views-fuji-cat.json", flush=True)


if __name__ == "__main__":
    import sys

    DATA.mkdir(exist_ok=True)
    if "--fuji-cat" in sys.argv:
        fuji_categories()
    else:
        fujimi()
        views()
        fuji_categories()
