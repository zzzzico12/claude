"""評価用：観測気球（ラジオゾンデ）の実際の飛行記録を SondeHub の公開アーカイブから集める

- https://history.sondehub.org の date/YYYY/MM/DD/<serial>.json は、1つの飛行の「最初・いちばん高い・最後」の3点の要約
- 要約で「地上近くから記録があり、高く上がって割れ、低いところまで落ちてくるまで記録がある」飛行を選ぶ
- 観測所（/sites）の近くから上がったものだけにし、同じ観測所は2つまで。日本の観測所のものは優先して入れる
- 選んだ飛行の全部の記録（serial/<serial>.json.gz）を取り、[時刻, 緯度, 経度, 高さ] に縮めて data/flights.json に保存する
- データは CC BY-SA 2.0（SondeHub）。data/ は Git に入れない。取りすぎないように、同時に 6 本まで

使い方：uv run python scripts/collect_flights.py [日付 ...]（既定：2026-11-10 2026-11-20 2026-11-30）
"""

import gzip
import json
import math
import re
import sys
import time
import zlib
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

BASE = "https://history.sondehub.org"
UA = "advent26-balloon-flight-simulator/0.1 (evaluation; https://github.com/zzzzico12/claude)"
OUT = Path(__file__).resolve().parent.parent / "data"
CACHE = OUT / "sondehub"
PER_SITE = 2
MAX_FLIGHTS = 60


def get(url: str, binary=False):
    for attempt in range(4):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept-Encoding": "identity"})
            with urllib.request.urlopen(req, timeout=60) as r:
                b = r.read()
                # 要約の一部は gzip のまま置かれている（先頭が 1f 8b）
                if not binary and b[:2] == b"\x1f\x8b":
                    b = gzip.decompress(b)
                return b if binary else b.decode("utf-8")
        except Exception as e:  # noqa: BLE001
            if attempt == 3:
                raise
            print("  やり直し", url, e, file=sys.stderr)
            time.sleep(2 * (attempt + 1))


def cached(name: str, url: str, binary=False):
    p = CACHE / name
    if p.exists():
        return p.read_bytes() if binary else p.read_text()
    v = get(url, binary)
    p.parent.mkdir(parents=True, exist_ok=True)
    (p.write_bytes if binary else p.write_text)(v)
    return v


def dist_km(a, b):
    la1, lo1, la2, lo2 = map(math.radians, (a[0], a[1], b[0], b[1]))
    h = math.sin((la2 - la1) / 2) ** 2 + math.cos(la1) * math.cos(la2) * math.sin((lo2 - lo1) / 2) ** 2
    return 2 * 6371 * math.asin(min(1, math.sqrt(h)))


def num(v):
    try:
        return float(v)
    except (TypeError, ValueError):
        return None


def main():
    dates = sys.argv[1:] or ["2026-11-10", "2026-11-20", "2026-11-30"]
    sites = json.loads(cached("sites.json", "https://api.v2.sondehub.org/sites"))
    site_pos = {k: (v["position"][1], v["position"][0], v.get("station_name", k)) for k, v in sites.items() if v.get("position")}

    # 1. 要約から候補を選ぶ
    cands = []
    for d in dates:
        y, m, dd = d.split("-")
        xml = cached(f"list-{d}.xml", f"{BASE}/?list-type=2&prefix=date/{y}/{m}/{dd}/")
        keys = re.findall(r"<Key>([^<]+\.json)</Key>", xml)
        print(d, len(keys), "本", file=sys.stderr)

        def summary(key):
            try:
                return key, json.loads(cached(key.replace("/", "_"), f"{BASE}/{key}"))
            except Exception as e:  # noqa: BLE001
                print("  取れない", key, e, file=sys.stderr)
                return key, None

        with ThreadPoolExecutor(6) as ex:
            for key, s in ex.map(summary, keys):
                if not s or len(s) < 3:
                    continue
                first, top, last = s[0], s[1], s[-1]
                a0, a1, a2 = num(first.get("alt")), num(top.get("alt")), num(last.get("alt"))
                if None in (a0, a1, a2):
                    continue
                # 地上近く（1,500 m より下）から、18 km より上で割れて、2,500 m より下まで記録がある
                if not (a0 < 1500 and a1 > 18000 and a2 < 2500 and last["datetime"] > top["datetime"]):
                    continue
                p0 = (num(first["lat"]), num(first["lon"]))
                near = min(((dist_km(p0, (la, lo)), sid, name) for sid, (la, lo, name) in site_pos.items()), default=None)
                if not near or near[0] > 30:
                    continue
                cands.append({"serial": first["serial"], "site": near[1], "siteName": near[2], "date": d, "type": first.get("type")})
    print("候補", len(cands), file=sys.stderr)

    # 2. 観測所ごとに2つまで。日本（47xxx）を先に、あとは観測所の番号でばらす
    cands.sort(key=lambda c: (not c["site"].startswith("47"), zlib.crc32(c["site"].encode()) % 997, c["serial"]))
    per = {}
    chosen = []
    for c in cands:
        if per.get(c["site"], 0) >= PER_SITE:
            continue
        per[c["site"]] = per.get(c["site"], 0) + 1
        chosen.append(c)
    chosen = chosen[: MAX_FLIGHTS * 2]  # 全部の記録で落とすものがあるので多めに

    # 3. 全部の記録を取り、縮める
    def full(c):
        try:
            raw = cached(f"serial_{c['serial']}.json.gz", f"{BASE}/serial/{c['serial']}.json.gz", binary=True)
            rows = json.loads(gzip.decompress(raw))
        except Exception as e:  # noqa: BLE001
            print("  記録なし", c["serial"], e, file=sys.stderr)
            return None
        seen = {}
        for r in rows:
            t, la, lo, al = r.get("datetime"), num(r.get("lat")), num(r.get("lon")), num(r.get("alt"))
            if not t or None in (la, lo, al) or (la == 0 and lo == 0):
                continue
            ts = time.mktime(time.strptime(t[:19], "%Y-%m-%dT%H:%M:%S")) - time.timezone
            seen[int(ts)] = (int(ts), round(la, 5), round(lo, 5), round(al, 1))
        track = sorted(seen.values())
        if len(track) < 200:
            return None
        # 10 秒ごとに間引く
        thin, last = [], -1e9
        for p in track:
            if p[0] - last >= 10:
                thin.append(p)
                last = p[0]
        thin.append(track[-1]) if thin[-1] != track[-1] else None
        return {**c, "track": thin}

    with ThreadPoolExecutor(6) as ex:
        flights = [f for f in ex.map(full, chosen) if f]
    flights = flights[:MAX_FLIGHTS]
    OUT.mkdir(exist_ok=True)
    (OUT / "flights.json").write_text(json.dumps(flights, ensure_ascii=False))
    print("保存", len(flights), "本 →", OUT / "flights.json", file=sys.stderr)
    by = {}
    for f in flights:
        by[f["siteName"]] = by.get(f["siteName"], 0) + 1
    print(by, file=sys.stderr)


if __name__ == "__main__":
    main()
