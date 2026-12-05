"""4つの美術館の絵を集める（pnpm prepare-data の1つめ）

1. Wikidata（CC0）から、美術館ごとに「絵（Q3305213）で、所蔵番号（P217）の所蔵館（P195）がその美術館」のものを引く。
   作家（P170）と、作家・作品の芸術運動（P135：印象派など）も。作家が分からない絵（匿名など）は除く
2. 美術館の API で、パブリックドメインで画像があるものだけを残す（どれもキー不要）
   - シカゴ美術館（AIC）：所蔵番号でまとめて検索。IIIF の画像は `AIC-User-Agent` を付けないと 403
   - メトロポリタン美術館（Met）：Wikidata の Met object ID（P3634）で1点ずつ
   - クリーブランド美術館（CMA）：パブリックドメインの絵の一覧（約4,000点）を取り、所蔵番号で合わせる
   - アムステルダム国立美術館（Rijksmuseum）：所蔵番号で検索し、Linked Art の JSON-LD から画像（IIIF、Micrio）を引く
3. ばらばらに並べて、美術館ごとに PER_MUSEUM 点まで。長い辺 400px の画像を data/images/ に取る（ベクトルにするため）

出力：data/works.json（作品の一覧）、data/images/<id>.jpg。美術館の応答は data/cache/ に保存して、やり直しても聞き直さない
"""

from __future__ import annotations

import hashlib
import io
import json
import random
import sys
import time
import urllib.parse
import urllib.request
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
CACHE = DATA / "cache"
IMAGES = DATA / "images"
UA = "advent-calendar-demo/similar-artwork-search (non-commercial; https://github.com/zzzzico12/claude)"
PER_MUSEUM = 900
SEED = 14

MUSEUMS = {
    "aic": {"q": "Q239303", "name": "The Art Institute of Chicago", "ja": "シカゴ美術館"},
    "met": {"q": "Q160236", "name": "The Metropolitan Museum of Art", "ja": "メトロポリタン美術館"},
    "cma": {"q": "Q657415", "name": "The Cleveland Museum of Art", "ja": "クリーブランド美術館"},
    "rijks": {"q": "Q190804", "name": "Rijksmuseum", "ja": "アムステルダム国立美術館"},
}


# 直前の get が保存した応答を使ったか（使ったときは、待たなくてよい）
FROM_CACHE = False


def pause(sec: float) -> None:
    if not FROM_CACHE:
        time.sleep(sec)


def get(url: str, headers: dict | None = None, data: bytes | None = None, cache: bool = True, retries: int = 3) -> bytes:
    """GET（data があれば POST）。応答は data/cache に保存する"""
    global FROM_CACHE
    key = hashlib.sha1((url + (data.decode() if data else "")).encode()).hexdigest()
    path = CACHE / key
    FROM_CACHE = cache and path.exists()
    if FROM_CACHE:
        return path.read_bytes()
    h = {"User-Agent": UA, **(headers or {})}
    for i in range(retries):
        try:
            req = urllib.request.Request(url, data=data, headers=h)
            with urllib.request.urlopen(req, timeout=60) as r:
                body = r.read()
            if cache:
                path.write_bytes(body)
            return body
        except urllib.error.HTTPError as e:
            if e.code in (404, 410):
                if cache:
                    path.write_bytes(b"")
                return b""
            if i == retries - 1:
                raise
        except Exception:
            if i == retries - 1:
                raise
        time.sleep(2 * (i + 1))
    return b""


def sparql(q: str) -> list[dict]:
    # 長い問い合わせは URL に入らない（503 になる）ので、POST で送る
    body = urllib.parse.urlencode({"query": q, "format": "json"}).encode()
    h = {"Accept": "application/sparql-results+json", "Content-Type": "application/x-www-form-urlencoded"}
    # Wikidata は混んでいると 503 を返す。少し待って聞き直す
    for i in range(5):
        try:
            return json.loads(get("https://query.wikidata.org/sparql", h, body))["results"]["bindings"]
        except urllib.error.HTTPError as e:
            if e.code not in (429, 500, 502, 503, 504) or i == 4:
                raise
            time.sleep(30 * (i + 1))
    return []


def qid(uri: str) -> str:
    return uri.rsplit("/", 1)[-1]


# ---------- 1. Wikidata ----------
def wikidata_works(museum_q: str) -> dict[str, dict]:
    """所蔵番号 → {wikidata, creators, work_movements, ext}"""
    rows = sparql(
        f"""SELECT ?w ?inv ?cr ?wm ?met ?cma WHERE {{
  ?w wdt:P31 wd:Q3305213; p:P217 ?st. ?st ps:P217 ?inv; pq:P195 wd:{museum_q}.
  ?w wdt:P170 ?cr. FILTER(isIRI(?cr)) FILTER(?cr != wd:Q4233718)
  OPTIONAL {{ ?w wdt:P135 ?wm }}
  OPTIONAL {{ ?w wdt:P3634 ?met }}
  OPTIONAL {{ ?w wdt:P11110 ?cma }}
}}"""
    )
    out: dict[str, dict] = {}
    for b in rows:
        inv = b["inv"]["value"].strip()
        w = out.setdefault(inv, {"wikidata": qid(b["w"]["value"]), "creators": set(), "work_movements": set(), "met": None, "cma": None})
        w["creators"].add(qid(b["cr"]["value"]))
        if "wm" in b:
            w["work_movements"].add(qid(b["wm"]["value"]))
        if "met" in b:
            w["met"] = b["met"]["value"]
        if "cma" in b:
            w["cma"] = b["cma"]["value"]
    return out


def wikidata_creators(qids: list[str]) -> dict[str, dict]:
    """作家 → {en, ja, movements}"""
    out: dict[str, dict] = {}
    for i in range(0, len(qids), 150):
        vals = " ".join(f"wd:{q}" for q in qids[i : i + 150])
        for b in sparql(
            f"""SELECT ?c ?en ?ja ?m WHERE {{ VALUES ?c {{ {vals} }}
  OPTIONAL {{ ?c rdfs:label ?en FILTER(LANG(?en)="en") }}
  OPTIONAL {{ ?c rdfs:label ?ja FILTER(LANG(?ja)="ja") }}
  OPTIONAL {{ ?c wdt:P135 ?m }} }}"""
        ):
            c = out.setdefault(qid(b["c"]["value"]), {"en": None, "ja": None, "movements": set()})
            if "en" in b:
                c["en"] = b["en"]["value"]
            if "ja" in b:
                c["ja"] = b["ja"]["value"]
            if "m" in b:
                c["movements"].add(qid(b["m"]["value"]))
        pause(1)
    return out


def wikidata_labels(qids: list[str]) -> dict[str, dict]:
    out: dict[str, dict] = {}
    for i in range(0, len(qids), 150):
        vals = " ".join(f"wd:{q}" for q in qids[i : i + 150])
        for b in sparql(
            f"""SELECT ?x ?en ?ja WHERE {{ VALUES ?x {{ {vals} }}
  OPTIONAL {{ ?x rdfs:label ?en FILTER(LANG(?en)="en") }} OPTIONAL {{ ?x rdfs:label ?ja FILTER(LANG(?ja)="ja") }} }}"""
        ):
            x = out.setdefault(qid(b["x"]["value"]), {})
            if "en" in b:
                x["en"] = b["en"]["value"]
            if "ja" in b:
                x["ja"] = b["ja"]["value"]
    return out


# ---------- 2. 美術館 ----------
AIC_H = {"AIC-User-Agent": UA}


def aic(invs: list[str]) -> dict[str, dict]:
    out = {}
    for i in range(0, len(invs), 100):
        body = json.dumps(
            {
                "query": {"bool": {"filter": [{"terms": {"main_reference_number": invs[i : i + 100]}}, {"term": {"is_public_domain": True}}, {"exists": {"field": "image_id"}}]}},
                "fields": ["id", "title", "artist_title", "date_display", "date_end", "image_id", "main_reference_number", "is_public_domain"],
                "limit": 100,
            }
        ).encode()
        j = json.loads(get("https://api.artic.edu/api/v1/artworks/search", {**AIC_H, "Content-Type": "application/json"}, body))
        for a in j.get("data", []):
            if not a.get("image_id") or not a.get("is_public_domain"):
                continue
            out[a["main_reference_number"]] = {
                "museumId": str(a["id"]),
                "title": a["title"],
                "artist": a.get("artist_title"),
                "date": a.get("date_display"),
                "year": a.get("date_end"),
                "image": f"https://www.artic.edu/iiif/2/{a['image_id']}/full/400,/0/default.jpg",
                "url": f"https://www.artic.edu/artworks/{a['id']}",
            }
        pause(1)
    return out


def met(object_id: str) -> dict | None:
    try:
        raw = get(f"https://collectionapi.metmuseum.org/public/collection/v1/objects/{object_id}")
    except Exception as e:
        # 続けて聞くと 403 で断られることがある。その作品はとばす
        print(f"  Met {object_id}：{e}", flush=True)
        time.sleep(10)
        return None
    if not raw:
        return None
    a = json.loads(raw)
    if not a.get("isPublicDomain") or not a.get("primaryImageSmall"):
        return None
    return {
        "museumId": str(a["objectID"]),
        "title": a.get("title"),
        "artist": a.get("artistDisplayName"),
        "date": a.get("objectDate"),
        "year": a.get("objectEndDate"),
        "image": a["primaryImageSmall"],
        "url": a.get("objectURL"),
    }


def cma_all() -> dict[str, dict]:
    out = {}
    skip = 0
    while True:
        q = urllib.parse.urlencode({"type": "Painting", "cc0": 1, "has_image": 1, "limit": 1000, "skip": skip})
        j = json.loads(get(f"https://openaccess-api.clevelandart.org/api/artworks/?{q}"))
        for a in j["data"]:
            web = (a.get("images") or {}).get("web") or {}
            if not web.get("url") or a.get("share_license_status") != "CC0":
                continue
            out[a["accession_number"]] = {
                "museumId": str(a["id"]),
                "title": a.get("title"),
                "artist": ((a.get("creators") or [{}])[0] or {}).get("description"),
                "date": a.get("creation_date"),
                "year": a.get("creation_date_latest"),
                "image": web["url"],
                "url": a.get("url"),
            }
        skip += 1000
        if skip >= j["info"]["total"]:
            break
        pause(1)
    return out


def rijks(inv: str) -> dict | None:
    try:
        return _rijks(inv)
    except Exception as e:
        print(f"  Rijksmuseum {inv}：{e}", flush=True)
        time.sleep(5)
        return None


def _rijks(inv: str) -> dict | None:
    q = urllib.parse.urlencode({"objectNumber": inv, "imageAvailable": "true"})
    raw = get(f"https://data.rijksmuseum.nl/search/collection?{q}")
    if not raw:
        return None
    items = json.loads(raw).get("orderedItems", [])
    if not items:
        return None
    n = items[0]["id"].rsplit("/", 1)[-1]
    raw = get(f"https://data.rijksmuseum.nl/{n}?_profile=la-framed")
    if not raw:
        return None
    a = json.loads(raw)
    names = [x for x in a.get("identified_by", []) if x.get("type") == "Name"]
    # 英語の題名があれば英語（言語の AAT 300388277）、なければはじめの名前
    en = [x for x in names if any(l.get("id", "").endswith("300388277") for l in x.get("language", []))]
    title = (en or names or [{}])[0].get("content")
    image = page = None
    for s in a.get("subject_of", []) or []:
        for d in s.get("digitally_carried_by", []) or []:
            for ap in d.get("access_point", []) or []:
                u = ap.get("id", "")
                if "iiif.micr.io" in u and not image:
                    image = u
                if "rijksmuseum.nl/" in u and "/collectie/" in u:
                    page = u
    if not image:
        return None
    # 画像がパブリックドメインか：Public Domain Mark（PDM）が付いているか（付く場所は作品によって違うので、全体から探す）
    public = "publicdomain/mark/1.0" in raw.decode("utf-8", "replace")
    iid = image.split("iiif.micr.io/", 1)[1].split("/", 1)[0]
    prod = a.get("produced_by") or {}
    artist = None
    for part in prod.get("part", []) or [prod]:
        for c in part.get("carried_out_by", []) or []:
            v = c.get("notation") or []
            v = v if isinstance(v, list) else [v]
            artist = next((x.get("@value") for x in v if isinstance(x, dict) and x.get("@language") == "en"), None) or (v[0].get("@value") if v and isinstance(v[0], dict) else None)
            if artist:
                break
        if artist:
            break
    ts = prod.get("timespan") or {}
    # 年の幅が2つ以上あるとき（描きはじめと描き終わりなど）は、はじめのものを使う
    if isinstance(ts, list):
        ts = ts[0] if ts else {}
    year = None
    if ts.get("end_of_the_end"):
        try:
            year = int(ts["end_of_the_end"][:4])
        except ValueError:
            pass
    date = next((x.get("content") for x in ts.get("identified_by", []) or [] if x.get("content")), None)
    return {"museumId": n, "title": title, "artist": artist, "date": date, "year": year, "image": f"https://iiif.micr.io/{iid}/full/400,/0/default.jpg", "url": page, "public": public}


def download(url: str, path: Path, headers: dict | None = None) -> bool:
    if path.exists():
        return True
    # 画像の URL に空白が入っていることがある（Met）
    url = urllib.parse.quote(url, safe=":/?=&%~+,")
    try:
        raw = get(url, headers, cache=False)
    except Exception as e:
        print(f"  画像を取れませんでした：{url}（{e}）", flush=True)
        return False
    if not raw:
        return False
    try:
        im = Image.open(io.BytesIO(raw)).convert("RGB")
    except Exception:
        return False
    im.thumbnail((400, 400), Image.LANCZOS)
    im.save(path, quality=88)
    return True


def main() -> None:
    CACHE.mkdir(parents=True, exist_ok=True)
    IMAGES.mkdir(parents=True, exist_ok=True)
    only = sys.argv[1:]
    rng = random.Random(SEED)
    works: list[dict] = []
    cma_list = None
    for key, m in MUSEUMS.items():
        if only and key not in only:
            continue
        t0 = time.time()
        wd = wikidata_works(m["q"])
        invs = sorted(wd)
        rng.shuffle(invs)
        print(f"{m['ja']}：Wikidata に {len(wd):,} 点", flush=True)
        got: list[tuple[str, dict]] = []
        if key == "aic":
            found = aic(invs)
            got = [(i, found[i]) for i in invs if i in found]
        elif key == "cma":
            cma_list = cma_list or cma_all()
            got = [(i, cma_list[i]) for i in invs if i in cma_list]
        else:
            for i in invs:
                if len(got) >= PER_MUSEUM * 1.1:
                    break
                r = None
                if key == "met" and wd[i]["met"]:
                    r = met(wd[i]["met"])
                    pause(0.5)
                elif key == "rijks":
                    r = rijks(i)
                    pause(0.2)
                if r:
                    got.append((i, r))
        n = 0
        fails = 0
        for inv, r in got:
            if n >= PER_MUSEUM:
                break
            if r.pop("public", True) is False:
                continue
            wid = f"{key}-{r['museumId']}"
            had = (IMAGES / f"{wid}.jpg").exists()
            if not download(r["image"], IMAGES / f"{wid}.jpg", AIC_H if key == "aic" else None):
                fails += 1
                # 続けて失敗するときは、配信が止まっているか、断られている。その美術館はそこでやめる（あとで取り直す）
                if fails >= 10:
                    print(f"  画像が続けて取れないので、{m['ja']}はここでやめます", flush=True)
                    break
                continue
            fails = 0
            w = wd[inv]
            works.append({"id": wid, "museum": key, "inv": inv, **r, "wikidata": w["wikidata"], "creators": sorted(w["creators"]), "workMovements": sorted(w["work_movements"])})
            n += 1
            if n % 100 == 0:
                print(f"  {n} 点", flush=True)
            if not had:
                time.sleep(0.5 if key == "aic" else 0.1)
        print(f"{m['ja']}：{n} 点（{time.time() - t0:.0f}秒）", flush=True)

    # ここまでを残しておく（このあとの Wikidata で失敗しても、やり直しが速いように）
    (DATA / "works-raw.json").write_text(json.dumps(works, ensure_ascii=False))
    # 作家と芸術運動の名前
    creators = wikidata_creators(sorted({c for w in works for c in w["creators"]}))
    moves = sorted({mv for c in creators.values() for mv in c["movements"]} | {mv for w in works for mv in w["workMovements"]})
    labels = wikidata_labels(moves)
    out = {
        "museums": MUSEUMS,
        "works": works,
        "creators": {k: {"en": v["en"], "ja": v["ja"], "movements": sorted(v["movements"])} for k, v in creators.items()},
        "movements": labels,
        "collectedAt": time.strftime("%Y-%m-%d"),
    }
    prev = DATA / "works.json"
    if only and prev.exists():
        # 一部の美術館だけ取り直したときは、ほかの美術館の作品を残す
        old = json.loads(prev.read_text())
        keep = [w for w in old["works"] if w["museum"] not in only]
        out["works"] = keep + works
        out["creators"] = {**old["creators"], **out["creators"]}
        out["movements"] = {**old["movements"], **out["movements"]}
    prev.write_text(json.dumps(out, ensure_ascii=False, indent=1))
    print(f"合わせて {len(out['works']):,} 点 → data/works.json", flush=True)


if __name__ == "__main__":
    main()
