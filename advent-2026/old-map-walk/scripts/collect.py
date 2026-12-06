"""マンハッタンの位置合わせ済み古地図（ニューヨーク公共図書館 NYPL の地図帳の 1 枚ずつ）を集める（uv run python scripts/collect.py）

1. Allmaps の API で、マンハッタンを約 330 m おきの点に区切り、その点を含む小さい地図（面積 1 km² 未満 = 地図帳の 1 枚）を探す
   （1 回 50 件までしか返らないので、面積でしぼると 1 点 20 件ほどになり、取りこぼさない）
2. NYPL の IIIF マニフェストから、地図帳の名前・発行年・権利（パブリックドメインか）を読む
3. data/maps.json に保存（キャッシュは data/cache/）。画面用の public/data/maps.json は scripts/build.mts で作る
"""
import hashlib, json, os, re, sys, time, urllib.request
from concurrent.futures import ThreadPoolExecutor

UA = "advent-2026/old-map-walk (https://github.com/zzzzico12/claude)"
HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CACHE = os.path.join(HERE, "data", "cache")
os.makedirs(CACHE, exist_ok=True)


def get(url: str, wait: float = 0.4):
    f = os.path.join(CACHE, hashlib.sha1(url.encode()).hexdigest()[:20] + ".json")
    if os.path.exists(f):
        return json.load(open(f))
    for k in range(4):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": UA})
            body = urllib.request.urlopen(req, timeout=90).read()
            break
        except Exception as e:  # 一時的な失敗はやり直す
            if k == 3:
                raise
            time.sleep(5 * (k + 1))
    open(f, "wb").write(body)
    time.sleep(wait)
    return json.loads(body)


def grid(step: float):
    # マンハッタン島をおおう範囲（南端のバッテリー〜北端のインウッド）
    lat = 40.700
    while lat <= 40.880:
        lon = -74.020
        while lon <= -73.905:
            yield round(lat, 4), round(lon, 4)
            lon += step * 1.32  # 緯度 40.8° では経度 1° が緯度 1° の 0.76 倍
        lat += step


def find_maps(step: float):
    maps, full, pts = {}, 0, list(grid(step))
    print(f"Allmaps：{len(pts)} 点", file=sys.stderr)
    # 1 回 1〜4 秒かかるので、3 本だけ同時に出す
    with ThreadPoolExecutor(3) as ex:
        res = list(ex.map(lambda p: get(f"https://api.allmaps.org/maps?limit=50&intersects={p[0]},{p[1]}&maxarea=1000000"), pts))
    for i, d in enumerate(res):
        if len(d) >= 50:
            full += 1
        for m in d:
            if "iiif.nypl.org" in m["resource"]["id"]:
                maps[m["id"]] = m
        if i % 100 == 0:
            print(f"  {i} / {len(pts)}  地図 {len(maps)}", file=sys.stderr)
    print(f"  50 件で打ち切られた点：{full}", file=sys.stderr)
    return maps


def strip(s: str) -> str:
    return re.sub(r"<[^>]+>", "", s).strip()


def nypl_meta(manifest_url: str):
    d = get(manifest_url, wait=0.3)
    meta = {m["label"]["en"][0]: [strip(v) for v in m["value"]["en"]] for m in d.get("metadata", [])}
    return d["label"]["en"][0], meta


def main():
    step = float(sys.argv[1]) if len(sys.argv) > 1 else 0.003
    found = find_maps(step)
    out = []

    def one(m):
        try:
            man = m["resource"]["partOf"][0]["partOf"][0]["id"]
        except (KeyError, IndexError):
            return None
        title, meta = nypl_meta(man)
        coll = meta.get("Collection", [])
        dates = meta.get("Date Issued", [])
        # 地図帳（巻）の発行年：Collection の最後の「Atlas 108. Vol. 1, [1903?].」や Date Issued の単独の年
        years = [int(y) for y in re.findall(r"\b(1[6-9]\d\d)\b", " ".join(dates))]
        rights = " ".join(meta.get("Rights", []))
        return {
            "id": m["id"].rsplit("/", 1)[1],
            "annotation": m["id"],
            "image": m["resource"]["id"],
            "manifest": man,
            "uuid": man.rsplit("/", 1)[1],
            "title": title,
            "volume": coll[-1] if coll else "",
            "collection": coll,
            "publisher": meta.get("Names", []),
            "dates": dates,
            "years": years,
            "publicDomain": "believes that this item is in the public domain" in rights,
            "gcps": [{"px": g["resource"], "geo": g["geo"]} for g in m["gcps"]],
            "mask": m["resourceMask"],
            "transformation": m.get("transformation", {}).get("type", "polynomial"),
            "area": m.get("_allmaps", {}).get("area"),
            "scale": m.get("_allmaps", {}).get("scale"),
        }

    with ThreadPoolExecutor(2) as ex:
        for i, r in enumerate(ex.map(one, found.values())):
            if r:
                out.append(r)
            if i % 200 == 0:
                print(f"  NYPL {i} / {len(found)}", file=sys.stderr)
    json.dump(out, open(os.path.join(HERE, "data", "maps.json"), "w"), ensure_ascii=False)
    print(f"NYPL の地図：{len(out)} 枚（パブリックドメイン {sum(o['publicDomain'] for o in out)}）", file=sys.stderr)


if __name__ == "__main__":
    main()
