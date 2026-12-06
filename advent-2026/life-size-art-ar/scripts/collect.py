"""作品と寸法を集める（pnpm collect）

1. 有名な名画：Wikidata の絵画で、高さ（P2048）・幅（P2049）・画像（P18）があり、作者が 1955 年までに亡くなったもの。言語版の多い順
2. 美術館の作品：Day14（similar-artwork-search）の 4 館 3,600 点。各館の API から、寸法の文章と、美術館の数値の寸法を取る
   - シカゴ美術館：/api/v1/artworks?ids=…&fields=dimensions,dimensions_detail（100 件ずつ）
   - メトロポリタン美術館：/public/collection/v1/objects/{id} の dimensions（文章）と measurements（数値、cm）
   - クリーブランド美術館：/api/artworks/{id} の measurements（文章）と dimensions（数値、m）
   - アムステルダム国立美術館：Linked Art（id.rijksmuseum.nl）の referred_to_by（寸法の文章、英語）と dimension（数値、cm）
3. data/famous.json・data/museum.json に書く。取った返事は data/cache/ に残し、2 回目からは取りにいかない（同時に 4 本まで）
"""

from __future__ import annotations

import hashlib
import json
import math
import sys
import time
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
CACHE = DATA / "cache"
DAY14 = ROOT.parent / "similar-artwork-search" / "public" / "data" / "works.json"
UA = "advent-2026/life-size-art-ar (https://github.com/zzzzico12/claude)"


def get(url: str, headers: dict | None = None, data: bytes | None = None) -> bytes:
    key = hashlib.sha1((url + (data.decode() if data else "")).encode()).hexdigest()
    p = CACHE / key
    if p.exists():
        return p.read_bytes()
    for attempt in range(4):
        try:
            req = urllib.request.Request(url, data=data, headers={"User-Agent": UA, **(headers or {})})
            with urllib.request.urlopen(req, timeout=60) as r:
                b = r.read()
            CACHE.mkdir(parents=True, exist_ok=True)
            p.write_bytes(b)
            time.sleep(0.15)
            return b
        except urllib.error.HTTPError as e:
            if e.code == 404:
                CACHE.mkdir(parents=True, exist_ok=True)
                p.write_bytes(b"null")
                return b"null"
            print(f"  やり直し {url}：{e}", file=sys.stderr)
            time.sleep(3 * (attempt + 1))
        except Exception as e:  # noqa: BLE001
            print(f"  やり直し {url}：{e}", file=sys.stderr)
            time.sleep(3 * (attempt + 1))
    return b"null"


def famous() -> None:
    # 言語版の多い絵画の一覧は QLever（フライブルク大学の Wikidata 検索。公式の検索は重い集計で時間切れになる）で。
    # 中身（寸法・名前・画像・作者の亡くなった年・所蔵）は Wikidata の公式 API で 50 件ずつ
    q = (
        "PREFIX wd: <http://www.wikidata.org/entity/> PREFIX wdt: <http://www.wikidata.org/prop/direct/> PREFIX wikibase: <http://wikiba.se/ontology#> "
        "SELECT ?p ?links WHERE { ?p wdt:P31 wd:Q3305213 . ?p wikibase:sitelinks ?links . FILTER(?links >= 20) } ORDER BY DESC(?links) LIMIT 400"
    )
    rows = json.loads(get("https://qlever.dev/api/wikidata?" + urllib.parse.urlencode({"query": q}), {"Accept": "application/sparql-results+json"}))["results"]["bindings"]
    links = {r["p"]["value"].rsplit("/", 1)[1]: int(r["links"]["value"]) for r in rows}

    def entities(ids: list[str]) -> dict:
        out = {}
        for k in range(0, len(ids), 50):
            d = json.loads(get("https://www.wikidata.org/w/api.php?" + urllib.parse.urlencode({"action": "wbgetentities", "ids": "|".join(ids[k : k + 50]), "props": "labels|claims", "languages": "ja|en", "format": "json"})))
            out.update(d.get("entities", {}))
        return out

    def claims(e: dict, p: str) -> list:
        return [c["mainsnak"].get("datavalue", {}).get("value") for c in e.get("claims", {}).get(p, []) if c["mainsnak"].get("snaktype") == "value"]

    def label(e: dict | None, lang: str) -> str | None:
        return ((e or {}).get("labels", {}).get(lang) or {}).get("value")

    # 露骨な性的描写の作品は、だれでも開くデモに出さない
    EXCLUDE = {"Q334138"}  # 世界の起源（クールベ）
    UNIT = {"Q174728": 1, "Q174789": 0.1, "Q11573": 100, "Q218593": 2.54}
    paint = entities(list(links))
    creators = sorted({c["id"] for e in paint.values() for c in claims(e, "P170") if isinstance(c, dict)})
    cols = sorted({c["id"] for e in paint.values() for c in claims(e, "P195") if isinstance(c, dict)})
    people = entities(creators + cols)
    out = []
    for qid, e in paint.items():
        h, w, img = claims(e, "P2048"), claims(e, "P2049"), claims(e, "P18")
        if not (h and w and img) or qid in EXCLUDE:
            continue
        hu, wu = h[0]["unit"].rsplit("/", 1)[1], w[0]["unit"].rsplit("/", 1)[1]
        if hu not in UNIT or wu not in UNIT:
            continue
        cr = [people.get(c["id"]) for c in claims(e, "P170") if isinstance(c, dict)]
        died = [d["time"][1:5] for p in cr if p for d in claims(p, "P570") if isinstance(d, dict)]
        # 作者が 1955 年までに亡くなった（日本でも保護期間が切れている）ものだけ
        if not died or max(int(y) for y in died) > 1955:
            continue
        inc = [d["time"][1:5] for d in claims(e, "P571") if isinstance(d, dict)]
        # 所蔵：終わりの年（P582）が付いていない、今の所蔵を先に
        cur = [c for c in e.get("claims", {}).get("P195", []) if c["mainsnak"].get("snaktype") == "value" and "P582" not in c.get("qualifiers", {})]
        cur.sort(key=lambda c: c.get("rank") != "preferred")
        col = [people.get(c["mainsnak"]["datavalue"]["value"]["id"]) for c in cur]
        file = img[0].replace(" ", "_")
        out.append(
            {
                "id": f"wd-{qid}",
                "wikidata": qid,
                "title": label(e, "ja") or label(e, "en"),
                "titleEn": label(e, "en"),
                "artist": label(cr[0], "ja") or label(cr[0], "en") if cr and cr[0] else None,
                "artistEn": label(cr[0], "en") if cr and cr[0] else None,
                "date": inc[0] if inc else None,
                "museum": next((label(c, "ja") or label(c, "en") for c in col if c), None),
                "image": f"https://commons.wikimedia.org/wiki/Special:FilePath/{urllib.parse.quote(file)}?width=1600",
                "commons": f"https://commons.wikimedia.org/wiki/File:{urllib.parse.quote(file)}",
                "url": f"https://www.wikidata.org/wiki/{qid}",
                "heightCm": round(float(h[0]["amount"]) * UNIT[hu], 1),
                "widthCm": round(float(w[0]["amount"]) * UNIT[wu], 1),
                "links": links[qid],
            }
        )
    out.sort(key=lambda x: -x["links"])
    # 条件に合うものは全部（2026-12-06 は 320 点）。はじめは上位 80 点にしていたが、一覧をスワイプで選ぶ形にしたので全部入れる
    out = out[:400]
    # 高さと幅の取りちがえを、Commons の画像の縦横で直す（評価で、オフィーリア・モンマジュールの夕暮れが入れかわっていた）
    # 寸法の比（幅÷高さ）が画像の比の逆数に近く（10% 以内）、そのままでは 30% 以上ちがうときだけ入れかえる
    for k in range(0, len(out), 50):
        b = out[k : k + 50]
        titles = ["File:" + urllib.parse.unquote(x["commons"].split("/File:")[1]).replace("_", " ") for x in b]
        j = json.loads(get("https://commons.wikimedia.org/w/api.php?" + urllib.parse.urlencode({"action": "query", "prop": "imageinfo", "iiprop": "size", "format": "json", "titles": "|".join(titles)})))
        norm = {n["to"]: n["from"] for n in j.get("query", {}).get("normalized", [])}
        for pg in j.get("query", {}).get("pages", {}).values():
            t = norm.get(pg["title"], pg["title"])
            if t not in titles or not pg.get("imageinfo"):
                continue
            x = b[titles.index(t)]
            img = pg["imageinfo"][0]["width"] / pg["imageinfo"][0]["height"]
            dims = x["widthCm"] / x["heightCm"]
            if abs(math.log(img / dims)) > math.log(1.3) and abs(math.log(img * dims)) < math.log(1.1):
                x["heightCm"], x["widthCm"] = x["widthCm"], x["heightCm"]
                x["swapped"] = True
                print(f"  高さと幅を入れかえた：{x['title']}（Wikidata {x['widthCm']} × {x['heightCm']} → {x['heightCm']} × {x['widthCm']}）", file=sys.stderr)
    # 画像が大きすぎて Commons が小さい画像を作れないもの（Google Arts & Culture の超高解像度の画像など。「Original too large to thumbnail」）は、
    # その絵の Commons の分類（P373）から、縦横の比が寸法と合う別の画像（長い辺 1,500〜12,000 画素）を選ぶ
    def thumb_ok(file_url: str) -> bool:
        """小さい画像を作れるか。作れない（422「Original too large to thumbnail」）ときだけ False。混んでいる（429 など）ときは待ってやり直す"""
        for attempt in range(6):
            try:
                req = urllib.request.Request(file_url.replace("width=1600", "width=330"), headers={"User-Agent": UA})
                with urllib.request.urlopen(req, timeout=60) as r:
                    r.read()
                    return True
            except urllib.error.HTTPError as e:
                if e.code == 422:
                    return False
                time.sleep(5 * (attempt + 1))
            except Exception:  # noqa: BLE001
                time.sleep(5 * (attempt + 1))
        return True  # 分からないときは、元の画像のまま

    import unicodedata

    def plain(t: str) -> str:
        return "".join(c for c in unicodedata.normalize("NFKD", t.lower()) if not unicodedata.combining(c))

    STOP = {"the", "of", "a", "an", "and", "in", "on", "at", "with", "de", "la", "le", "les", "du", "des", "van", "von", "der", "portrait"}
    fixed = 0
    # Commons には同時に 2 本まで（多いと 429 で断られる）
    with ThreadPoolExecutor(2) as ex:
        ok_list = list(ex.map(lambda x: thumb_ok(x["image"]), out))
    for x, ok in zip(out, ok_list):
        if ok:
            continue
        # 選ぶ画像のファイル名に、作者の名字か、英語の題名の言葉（2 つ以上）が入っていること（別の絵・展示室の写真・切手を選ばないように）
        surname = plain((x.get("artistEn") or "").split()[-1]) if x.get("artistEn") else ""
        words = [w for w in plain(x.get("titleEn") or "").replace("-", " ").split() if len(w) > 2 and w not in STOP]
        e = paint.get(x["wikidata"], {})
        cat = next(iter(claims(e, "P373")), None)
        best = None
        if cat:
            j = json.loads(get("https://commons.wikimedia.org/w/api.php?" + urllib.parse.urlencode({"action": "query", "generator": "categorymembers", "gcmtitle": f"Category:{cat}", "gcmtype": "file", "gcmlimit": 100, "prop": "imageinfo", "iiprop": "size|mime", "format": "json"})))
            for pg in j.get("query", {}).get("pages", {}).values():
                ii = (pg.get("imageinfo") or [{}])[0]
                w_, h_ = ii.get("width", 0), ii.get("height", 0)
                if ii.get("mime") not in ("image/jpeg", "image/png") or not (1500 <= max(w_, h_) <= 12000):
                    continue
                if abs(math.log((w_ / h_) / (x["widthCm"] / x["heightCm"]))) > math.log(1.1):
                    continue
                tl = plain(pg["title"])
                if any(k in tl for k in ("detail", "frame", "museum", "room", "x-ray", "infrared", "fortepan", "stamp", "postage", "year ", "copy", "replica", "exhibition")):
                    continue
                if not ((surname and surname in tl) or sum(w in tl for w in words) >= 2):
                    continue
                if not best or max(w_, h_) > best[1]:
                    best = (pg["title"], max(w_, h_))
        if best:
            file = best[0].split(":", 1)[1].replace(" ", "_")
            x["image"] = f"https://commons.wikimedia.org/wiki/Special:FilePath/{urllib.parse.quote(file)}?width=1600"
            x["commons"] = f"https://commons.wikimedia.org/wiki/File:{urllib.parse.quote(file)}"
            fixed += 1
            print(f"  画像を替えた：{x['title']} → {best[0]}", file=sys.stderr)
        else:
            x["noImage"] = True
            print(f"  画像が使えない：{x['title']}", file=sys.stderr)
    out = [x for x in out if not x.get("noImage")]
    (DATA / "famous.json").write_text(json.dumps(out, ensure_ascii=False, indent=1))
    print(f"有名な名画：{len(out)} 点（候補 {len(links)}。画像を替えた {fixed}）", file=sys.stderr)


def museum() -> None:
    works = json.loads(DAY14.read_text())["works"]
    out: list[dict] = []

    # シカゴ：100 件ずつ
    aic = [w for w in works if w["museum"] == "aic"]
    for k in range(0, len(aic), 100):
        ids = ",".join(w["id"].split("-", 1)[1] for w in aic[k : k + 100])
        d = json.loads(get(f"https://api.artic.edu/api/v1/artworks?ids={ids}&limit=100&fields=id,dimensions,dimensions_detail,artwork_type_title"))
        by = {str(x["id"]): x for x in d.get("data", [])}
        for w in aic[k : k + 100]:
            x = by.get(w["id"].split("-", 1)[1])
            if not x:
                continue
            truths = [{"heightCm": dd["height"], "widthCm": dd["width"], "part": dd.get("clarification")} for dd in x.get("dimensions_detail") or [] if dd.get("height") and dd.get("width")]
            out.append({**w, "text": x.get("dimensions"), "truth": truths[0] if truths else None, "truths": truths, "type": x.get("artwork_type_title")})

    # メトロポリタン美術館の API は、2026-12-06 には 403（アクセス拒否）を返した。Day14 で取った返事（同じ API）が残っているので、それを使う
    met_cache: dict[str, dict] = {}
    for f in (ROOT.parent / "similar-artwork-search" / "data" / "cache").glob("*"):
        try:
            d = json.loads(f.read_bytes())
        except Exception:  # noqa: BLE001
            continue
        if isinstance(d, dict) and "objectID" in d:
            met_cache[str(d["objectID"])] = d

    def met(w: dict) -> dict | None:
        x = met_cache.get(w["id"].split("-", 1)[1])
        if not x:
            return None
        truths = []
        for m in x.get("measurements") or []:
            em = m.get("elementMeasurements") or {}
            if em.get("Height") and em.get("Width"):
                truths.append({"heightCm": em["Height"], "widthCm": em["Width"], "part": m.get("elementName")})
        return {**w, "text": x.get("dimensions"), "truth": truths[0] if truths else None, "truths": truths, "type": x.get("classification")}

    def cma(w: dict) -> dict | None:
        x = json.loads(get(f"https://openaccess-api.clevelandart.org/api/artworks/{w['id'].split('-', 1)[1]}?fields=measurements,dimensions,type"))
        if not x or "data" not in x:
            return None
        d = x["data"]
        dims = d.get("dimensions") or {}
        truths = [{"heightCm": round(v["height"] * 100, 2), "widthCm": round(v["width"] * 100, 2), "part": part} for part, v in dims.items() if isinstance(v, dict) and v.get("height") and v.get("width")]
        return {**w, "text": d.get("measurements"), "truth": truths[0] if truths else None, "truths": truths, "type": d.get("type")}

    def rijks(w: dict) -> dict | None:
        x = json.loads(get(f"https://id.rijksmuseum.nl/{w['id'].split('-', 1)[1]}", {"Accept": "application/ld+json"}))
        if not x:
            return None
        # 英語の寸法の文章（height … x width …）
        texts = [r.get("content") for r in x.get("referred_to_by", []) if isinstance(r.get("content"), str) and ("height" in r["content"] or "width" in r["content"] or "depth" in r["content"])]
        texts = [t for t in texts if t and not any(c in t for c in ("hoogte", "breedte", "diepte"))]
        hw: dict[str, dict[str, float]] = {}
        for dm in x.get("dimension", []):
            what = [n.get("@value") for c in dm.get("classified_as", []) for n in c.get("notation", []) if n.get("@language") == "en"]
            part = ",".join(i.get("content", "") for i in dm.get("identified_by", []))
            unit = (dm.get("unit") or {}).get("id", "")
            try:
                val = float(dm.get("value"))
            except (TypeError, ValueError):
                continue
            # 単位：300379098 = cm、300379097 = mm
            if unit.endswith("300379097"):
                val /= 10
            elif not unit.endswith("300379098"):
                continue
            if what and what[0] in ("height", "width"):
                hw.setdefault(part, {})[what[0]] = val
        truths = [{"heightCm": v["height"], "widthCm": v["width"], "part": part or None} for part, v in hw.items() if "height" in v and "width" in v]
        return {**w, "text": "; ".join(texts) or None, "truth": truths[0] if truths else None, "truths": truths, "type": None}

    for name, fn in (("met", met), ("cma", cma), ("rijks", rijks)):
        ws = [w for w in works if w["museum"] == name]
        with ThreadPoolExecutor(4) as ex:
            got = [r for r in ex.map(fn, ws) if r]
        out += got
        print(f"{name}：{len(got)} / {len(ws)}", file=sys.stderr)
    (DATA / "museum.json").write_text(json.dumps(out, ensure_ascii=False, indent=0))
    have_text = sum(1 for x in out if x.get("text"))
    have_truth = sum(1 for x in out if x.get("truth"))
    print(f"美術館の作品：{len(out)}（寸法の文章 {have_text}・数値の寸法 {have_truth}）", file=sys.stderr)


if __name__ == "__main__":
    DATA.mkdir(exist_ok=True)
    if "--museum-only" not in sys.argv:
        famous()
    if "--famous-only" not in sys.argv:
        museum()
