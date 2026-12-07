"""ダーウィンが集めた標本の記録を GBIF から取る（uv run python scripts/specimens.py）

- 採集者（recordedBy）が Darwin の書き方の記録（「Darwin, C.」「Charles Darwin」「C. Darwin」「Darwin」など）
- 航海の間（1831〜1836 年）か、年がないもの。データセット（ロンドン自然史博物館など）とライセンスも
- data/specimens.json（画面用は scripts/build.mts で寄港地に割り当てて public/data/ に）
"""
import json, os, sys, time, urllib.parse, urllib.request

UA = "advent-2026/darwin-voyage-map (https://github.com/zzzzico12/claude)"
HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
NAMES = ["Darwin, C.", "Charles Darwin", "C. Darwin", "Darwin", "Darwin, Charles", "Charles Robert Darwin", "C.R. Darwin", "Darwin, C.R.", "Darwin C."]


def get(url):
    for k in range(4):
        try:
            return json.load(urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": UA}), timeout=60))
        except Exception:
            if k == 3:
                raise
            time.sleep(5 * (k + 1))


def main():
    recs = {}
    for n in NAMES:
        off = 0
        while True:
            q = urllib.parse.urlencode({"recordedBy": n, "limit": 300, "offset": off})
            d = get(f"https://api.gbif.org/v1/occurrence/search?{q}")
            for r in d["results"]:
                recs[r["key"]] = r
            off += 300
            time.sleep(0.5)
            if d["endOfRecords"]:
                break
        print(f"  {n}: 合わせて {len(recs)}", file=sys.stderr)
    # データセットの名前とライセンス
    ds = {}
    for k in {r.get("datasetKey") for r in recs.values()}:
        if k:
            d = get(f"https://api.gbif.org/v1/dataset/{k}")
            ds[k] = {"title": d.get("title"), "license": d.get("license"), "publisher": d.get("publishingOrganizationKey")}
            time.sleep(0.3)
    out = []
    for r in recs.values():
        y = r.get("year")
        if y and not (1831 <= y <= 1836):
            continue
        media = [m.get("identifier") for m in r.get("media", []) if m.get("type") == "StillImage" and m.get("identifier")]
        out.append({
            "key": r["key"],
            "name": r.get("scientificName") or r.get("verbatimScientificName") or "",
            "vernacular": r.get("vernacularName"),
            "kingdom": r.get("kingdom"),
            "class": r.get("class"),
            "order": r.get("order"),
            "family": r.get("family"),
            "basis": r.get("basisOfRecord"),
            "recordedBy": r.get("recordedBy"),
            "eventDate": r.get("eventDate") or r.get("verbatimEventDate"),
            "year": y,
            "month": r.get("month"),
            "locality": r.get("locality") or r.get("verbatimLocality"),
            "country": r.get("country"),
            "countryCode": r.get("countryCode"),
            "island": r.get("island") or r.get("islandGroup"),
            "lat": r.get("decimalLatitude"),
            "lon": r.get("decimalLongitude"),
            "institution": r.get("institutionCode"),
            "catalog": r.get("catalogNumber"),
            "dataset": ds.get(r.get("datasetKey"), {}).get("title"),
            "license": r.get("license") or ds.get(r.get("datasetKey"), {}).get("license"),
            "media": media[:2],
        })
    json.dump(out, open(os.path.join(HERE, "data", "specimens.json"), "w"), ensure_ascii=False, indent=0)
    print(f"標本：{len(out)} 件（航海の間か年なし）・データセット {len(ds)}", file=sys.stderr)


if __name__ == "__main__":
    main()
