"""昔の写真を集める（uv run python scripts/photos.py）

1. Wikimedia Commons：マンハッタンのまわり（中心から 11 km）で、パブリックドメインの印（テンプレート）が付き、
   撮影地点があり、撮った・描いた年が 1950 年より前のファイル → 画面で画像を地図に重ねる（public/data/photos-commons.json）
2. OldNYC（NYPL の写真に撮影地点を付けたもの。コードとデータは Apache-2.0）：マンハッタンの写真の場所・題名・年・NYPL のページ
   → 画像は出さず、場所の印とリンクだけ（NYPL が著作権を持つ写真が多いので）（public/data/photos-oldnyc.json）
   data/oldnyc/images.geojson・images.ndjson は https://github.com/danvk/oldnyc の data/ から取る
"""
import json, os, re, sys, time, urllib.parse, urllib.request

UA = "advent-2026/old-map-walk (https://github.com/zzzzico12/claude)"
HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(HERE, "data")
OUT = os.path.join(HERE, "public", "data")
# マンハッタン（とすぐまわり）
BOX = (-74.03, 40.69, -73.90, 40.88)
TEMPLATES = [
    "PD-US-expired", "PD-US", "PD-old-70", "PD-old-100", "PD-old", "PD-US-not_renewed", "PD-US-no_notice",
    "PD-1923", "PD-Art", "PD-scan", "PD-old-auto", "PD-old-auto-expired", "PD-heirs", "PD-USGov", "PD-author",
]


def get(params: dict):
    url = "https://commons.wikimedia.org/w/api.php?" + urllib.parse.urlencode({"format": "json", "formatversion": "2", **params})
    for k in range(4):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": UA})
            return json.load(urllib.request.urlopen(req, timeout=60))
        except Exception:
            if k == 3:
                raise
            time.sleep(5 * (k + 1))
    return None


def strip(s: str) -> str:
    return re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", s or "")).strip()


def commons():
    titles = set()
    for t in TEMPLATES:
        off = 0
        while True:
            d = get({"action": "query", "list": "search", "srnamespace": 6, "srlimit": 500, "sroffset": off,
                     "srsearch": f'nearcoord:11km,40.783,-73.966 hastemplate:"{t}"'})
            hits = d["query"]["search"]
            titles |= {h["title"] for h in hits}
            time.sleep(1)
            if "continue" not in d or not hits:
                break
            off = d["continue"]["sroffset"]
        print(f"  {t}: 合わせて {len(titles)} 件", file=sys.stderr)
    out = []
    tl = sorted(titles)
    for k in range(0, len(tl), 50):
        d = get({"action": "query", "titles": "|".join(tl[k:k + 50]), "prop": "imageinfo|coordinates",
                 "iiprop": "url|extmetadata|size", "iiurlwidth": 640, "colimit": "max",
                 "iiextmetadatafilter": "DateTimeOriginal|ImageDescription|Artist|LicenseShortName|ObjectName|Credit"})
        time.sleep(1)
        for p in d["query"]["pages"]:
            co = (p.get("coordinates") or [None])[0]
            ii = (p.get("imageinfo") or [None])[0]
            if not co or not ii:
                continue
            lon, lat = co["lon"], co["lat"]
            if not (BOX[0] < lon < BOX[2] and BOX[1] < lat < BOX[3]):
                continue
            m = ii.get("extmetadata", {})
            date = strip(m.get("DateTimeOriginal", {}).get("value", ""))
            y = re.search(r"\b(1[6-9]\d\d)\b", date)
            if not y or int(y.group(1)) >= 1950:
                continue
            lic = strip(m.get("LicenseShortName", {}).get("value", ""))
            if "public domain" not in lic.lower() and not lic.upper().startswith("PD"):
                continue
            out.append({
                "id": p["pageid"],
                "title": strip(m.get("ObjectName", {}).get("value", "")) or p["title"].removeprefix("File:").rsplit(".", 1)[0],
                "desc": strip(m.get("ImageDescription", {}).get("value", ""))[:300],
                "year": int(y.group(1)),
                "date": date[:40],
                "artist": strip(m.get("Artist", {}).get("value", ""))[:120],
                "license": lic,
                "lat": round(lat, 6),
                "lon": round(lon, 6),
                "thumb": ii.get("thumburl"),
                "tw": ii.get("thumbwidth"),
                "th": ii.get("thumbheight"),
                "page": ii.get("descriptionurl"),
            })
        print(f"  情報 {min(k + 50, len(tl))} / {len(tl)}（使えるもの {len(out)}）", file=sys.stderr)
    return out


def oldnyc():
    g = json.load(open(os.path.join(DATA, "oldnyc", "images.geojson")))
    meta = {}
    for line in open(os.path.join(DATA, "oldnyc", "images.ndjson")):
        o = json.loads(line)
        meta[o["id"]] = o
    pts: dict = {}
    for f in g["features"]:
        if not f.get("geometry"):
            continue
        lon, lat = f["geometry"]["coordinates"]
        if not (BOX[0] < lon < BOX[2] and BOX[1] < lat < BOX[3]):
            continue
        o = meta.get(f["id"], {})
        date = f["properties"].get("date") or o.get("date") or ""
        y = re.search(r"\b(1[6-9]\d\d)\b", str(date))
        key = f"{lat:.5f},{lon:.5f}"
        # 写真 1 枚：[NYPL の画像 id, 題名, 年, NYPL のページの id]
        item_page = (o.get("url") or f["properties"].get("url") or "").rsplit("/", 1)[-1]
        pts.setdefault(key, []).append([f["id"], (f["properties"].get("title") or "")[:110], int(y.group(1)) if y else None, item_page])
    out = [{"lat": float(k.split(",")[0]), "lon": float(k.split(",")[1]), "photos": v} for k, v in pts.items()]
    return out


def main():
    os.makedirs(OUT, exist_ok=True)
    if "--oldnyc-only" not in sys.argv:
        c = commons()
        json.dump(sorted(c, key=lambda x: x["year"]), open(os.path.join(OUT, "photos-commons.json"), "w"), ensure_ascii=False)
        print(f"Commons：{len(c)} 枚", file=sys.stderr)
    o = oldnyc()
    json.dump(o, open(os.path.join(OUT, "photos-oldnyc.json"), "w"), ensure_ascii=False, separators=(",", ":"))
    print(f"OldNYC：{sum(len(x['photos']) for x in o)} 枚・{len(o)} か所", file=sys.stderr)


if __name__ == "__main__":
    main()
