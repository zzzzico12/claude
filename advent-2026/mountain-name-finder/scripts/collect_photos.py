"""評価用の写真を集める（pnpm eval-photos）

Wikimedia Commons の写真のうち、構造化データに
  - 写っているもの（P180）＝ 山（public/data/peaks.json の Wikidata）
  - 撮影地点の座標（P1259）
があるものを探す。撮影地点が標高データの範囲の中にあり、山まで 2〜200 km のものだけ。
長い辺 1024px の縮小画像を data/photos/ に取り、data/photos.json に一覧（題名・作者・ライセンス・撮影地点・写っている山）を書く。
写真は手元の評価に使うだけで、Git にも画面にも入れない。浮世絵・地図・切手など写真でないものは、目で見て data/photos-exclude.txt に書いて外す
"""

from __future__ import annotations

import json
import math
import time
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
UA = "advent-2026/mountain-name-finder (https://github.com/zzzzico12/claude)"
API = "https://commons.wikimedia.org/w/api.php"
TOP = 150  # 標高の高い順に、Wikidata のある山をいくつ探すか（八ヶ岳・浅間山・男体山・丹沢なども入るように）
PER = 8  # 1つの山あたり最大（富士山ばかりにならないように）
LAT0, LAT1, LON0, LON1 = 34.5, 37.0, 137.5, 140.5


def get(params: dict) -> dict:
    url = API + "?" + urllib.parse.urlencode({**params, "format": "json", "formatversion": "2"})
    for i in range(4):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": UA}), timeout=60) as r:
                return json.loads(r.read())
        except Exception as e:
            print(f"  取り直し（{e}）", flush=True)
            time.sleep(5 * (i + 1))
    raise RuntimeError(url)


def dist_km(a: tuple[float, float], b: tuple[float, float]) -> float:
    p1, p2 = math.radians(a[0]), math.radians(b[0])
    dl = math.radians(b[1] - a[1])
    h = math.sin((p2 - p1) / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * 6371 * math.asin(math.sqrt(h))


def main() -> None:
    peaks = json.loads((ROOT / "public" / "data" / "peaks.json").read_text())
    byWd = {p["wd"]: p for p in peaks if p.get("wd")}
    targets = [p for p in peaks if p.get("wd")][:TOP]
    out: dict[str, dict] = {}
    prev = DATA / "photos.json"
    if prev.exists():
        out = {x["title"]: x for x in json.loads(prev.read_text())}
    (DATA / "photos").mkdir(parents=True, exist_ok=True)
    for pk in targets:
        res = get({"action": "query", "list": "search", "srnamespace": 6, "srlimit": 50, "srsearch": f"haswbstatement:P180={pk['wd']} haswbstatement:P1259"})
        hits = res["query"]["search"]
        n = 0
        for h in hits:
            if n >= PER:
                break
            title = h["title"]
            if title in out or not title.lower().endswith((".jpg", ".jpeg")):
                continue
            mid = f"M{h['pageid']}"
            ent = get({"action": "wbgetentities", "ids": mid})["entities"].get(mid, {})
            st = ent.get("statements", {})
            try:
                v = st["P1259"][0]["mainsnak"]["datavalue"]["value"]
                view = (v["latitude"], v["longitude"])
            except (KeyError, IndexError):
                continue
            if not (LAT0 < view[0] < LAT1 and LON0 < view[1] < LON1):
                continue
            depicts = [s["mainsnak"]["datavalue"]["value"]["id"] for s in st.get("P180", []) if s["mainsnak"].get("datavalue")]
            mountains = [w for w in depicts if w in byWd]
            d = dist_km(view, (pk["lat"], pk["lon"]))
            if not (2 <= d <= 200):
                continue
            ii = get({"action": "query", "titles": title, "prop": "imageinfo", "iiprop": "url|extmetadata|size", "iiurlwidth": 1024})["query"]["pages"][0]["imageinfo"][0]
            meta = ii.get("extmetadata", {})
            fname = f"{h['pageid']}.jpg"
            dest = DATA / "photos" / fname
            if not dest.exists():
                with urllib.request.urlopen(urllib.request.Request(ii["thumburl"], headers={"User-Agent": UA}), timeout=60) as r:
                    dest.write_bytes(r.read())
                time.sleep(1)
            out[title] = {
                "title": title,
                "file": fname,
                "page": ii["descriptionurl"],
                "license": meta.get("LicenseShortName", {}).get("value"),
                "artist": meta.get("Artist", {}).get("value"),
                "view": view,
                "mountains": mountains,
                "names": [byWd[w]["name"] for w in mountains],
                "width": ii.get("thumbwidth"),
                "height": ii.get("thumbheight"),
            }
            n += 1
        print(f"{pk['name']}（{pk['wd']}）：候補 {len(hits)}、取った {n}", flush=True)
        prev.write_text(json.dumps(list(out.values()), ensure_ascii=False, indent=1))
    print(f"合わせて {len(out)} 枚 → data/photos.json", flush=True)


if __name__ == "__main__":
    main()
