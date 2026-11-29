"""評価：学習に使われていない録音で、「絞り込みなし」と「GBIF で絞り込み」の正解率を比べる（uv run python scripts/eval.py）

- 録音：xeno-canto の、2026-01-07 以降に登録された鳥の録音。BirdNET+ V3.0 のモデルカードによると、xeno-canto の学習データは
  2026-01-06 までに集めたもの（同じ録音を Macaulay Library にも出していれば、そちら経由で学習に入っている可能性は残る）。
  場所（緯度・経度）と日付があるもの。1種3件まで。日本の録音と、世界の録音を分けて数える
- 分類：画面と同じモデル（public/model/birdnet.onnx）を onnxruntime で動かす。32 kHz・モノラルにして（ffmpeg）、3秒ずつ、種ごとに区切りの最大
- 正解：xeno-canto の種（属＋種小名）。学名の違い（Cettia diphone と Horornis diphone など）は GBIF の種の番号で比べる
- 比べる3つ：
  1. 絞り込みなし（BirdNET+ の全11,725種の並び）
  2. 鳥だけ（鳥以外の声の候補を外す）
  3. 鳥だけ＋GBIF（その場所・季節に記録がない鳥も外す。画面と同じ範囲：緯度 ±0.5°、前後1か月、記録が少なければ ±1.5°）
- 結果は data/eval-run.json に保存し、`--reuse` で分類し直さずに表だけ作り直せる

必要：XENO_CANTO_API_KEY（advent-2026/.env）、ffmpeg、先に `pnpm model` と `pnpm map-gbif`
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
import time
import urllib.parse
import urllib.request
from collections import Counter, defaultdict
from pathlib import Path

import numpy as np
import onnxruntime as ort

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
UA = "advent-calendar-demo/bird-song-identifier (non-commercial; https://github.com/zzzzico12/claude)"
SINCE = "2026-01-07"
RATE = 32000
SEG = RATE * 3
MAX_S = 120
PER_SPECIES = 3
LIMITS = {"japan": 100, "world": 200}
RUN = DATA / "eval-run.json"


def env_key() -> str:
    key = os.environ.get("XENO_CANTO_API_KEY", "")
    env = ROOT.parent / ".env"
    if not key and env.exists():
        # 同じ名前が2行あっても、空でない最後の値を使う
        for line in env.read_text().splitlines():
            if line.startswith("XENO_CANTO_API_KEY="):
                v = line.split("=", 1)[1].strip().strip('"').strip("'")
                key = v or key
    if not key:
        sys.exit("XENO_CANTO_API_KEY を advent-2026/.env に入れてください（xeno-canto のアカウントのページで作れます）")
    return key


def get_json(url: str) -> dict:
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.load(r)


def xc_search(query: str, key: str, limit: int) -> list[dict]:
    """xeno-canto API v3 で検索（1ページ 500 件まで）。1秒あけて次のページへ"""
    out: list[dict] = []
    page = 1
    while len(out) < limit * 4:
        url = f"https://xeno-canto.org/api/3/recordings?{urllib.parse.urlencode({'query': query, 'key': key, 'page': page, 'per_page': 500})}"
        j = get_json(url)
        out += j.get("recordings", [])
        if page >= int(j.get("numPages", 1)):
            break
        page += 1
        time.sleep(1)
    return out


def seconds(length: str) -> int:
    """xeno-canto の長さ（"1:12"・"1:02:03"）を秒に"""
    n = 0
    for part in (length or "0").split(":"):
        n = n * 60 + int(part or 0)
    return n


def pick(recs: list[dict], limit: int) -> list[dict]:
    """場所と日付がある録音を、1種 PER_SPECIES 件までに。5分より長い録音は使わない（はじめの2分しか聞かないのに、ファイルが大きい）"""
    per: Counter = Counter()
    keep = []
    for r in recs:
        if seconds(r.get("length", "")) > 300:
            continue
        lat, lon = r.get("lat"), r.get("lon") or r.get("lng")
        date = r.get("date") or ""
        if not lat or not lon or len(date) < 7 or date[5:7] in ("00", ""):
            continue
        sp = f"{r.get('gen', '')} {r.get('sp', '')}".strip()
        if per[sp] >= PER_SPECIES:
            continue
        per[sp] += 1
        keep.append(r)
        if len(keep) >= limit:
            break
    return keep


def download(url: str, path: Path) -> bool:
    """3回まで試す。途中で切れたら書かない"""
    for i in range(3):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": UA})
            data = urllib.request.urlopen(req, timeout=120).read()
            tmp = path.with_suffix(".part")
            tmp.write_bytes(data)
            tmp.rename(path)
            time.sleep(1)
            return True
        except Exception as e:  # noqa: BLE001
            print(f"\n  ダウンロードに失敗（{i + 1}回目）：{path.name} {e}", flush=True)
            time.sleep(3)
    return False


def decode(path: Path) -> np.ndarray:
    raw = subprocess.run(["ffmpeg", "-loglevel", "error", "-i", str(path), "-t", str(MAX_S), "-ac", "1", "-ar", str(RATE), "-f", "f32le", "-"], capture_output=True, check=True).stdout
    return np.frombuffer(raw, dtype=np.float32)


def classify(sess: ort.InferenceSession, audio: np.ndarray) -> np.ndarray:
    n = max(1, -(-len(audio) // SEG))
    best = None
    for i in range(n):
        x = np.zeros(SEG, dtype=np.float32)
        part = audio[i * SEG : (i + 1) * SEG]
        x[: len(part)] = part
        p = sess.run(None, {sess.get_inputs()[0].name: x[None, :]})[0][0]
        best = p if best is None else np.maximum(best, p)
    return best


def gbif_match(name: str, cache: dict) -> int | None:
    if name in cache:
        return cache[name]
    j = get_json(f"https://api.gbif.org/v1/species/match?{urllib.parse.urlencode({'name': name, 'class': 'Aves'})}")
    ok = j.get("matchType") != "NONE" and j.get("rank") in ("SPECIES", "SUBSPECIES")
    cache[name] = (j.get("speciesKey") or j.get("acceptedUsageKey") or j.get("usageKey")) if ok else None
    return cache[name]


def gbif_counts(lat: float, lon: float, month: int) -> dict[int, int]:
    """画面と同じ絞り込みの範囲（lib/gbif.ts）"""
    months = [((month + 10) % 12) + 1, month, (month % 12) + 1]
    for deg in (0.5, 1.5):
        dlon = deg / max(0.2, np.cos(np.radians(lat)))
        q = [("taxonKey", "212"), ("decimalLatitude", f"{lat - deg:.3f},{lat + deg:.3f}"), ("decimalLongitude", f"{lon - dlon:.3f},{lon + dlon:.3f}"), ("hasCoordinate", "true"), ("hasGeospatialIssue", "false"), ("limit", "0"), ("facet", "speciesKey"), ("facetLimit", "3000")]
        q += [("month", str(m)) for m in months]
        j = get_json(f"https://api.gbif.org/v1/occurrence/search?{urllib.parse.urlencode(q)}")
        time.sleep(0.3)
        if j["count"] >= 300 or deg == 1.5:
            return {int(c["name"]): c["count"] for c in j["facets"][0]["counts"]} if j.get("facets") else {}
    return {}


def run() -> list[dict]:
    key = env_key()
    labels = json.loads((ROOT / "public/model/labels.json").read_text())
    keys = json.loads((ROOT / "lib/gbif-keys.json").read_text())
    extra = json.loads((ROOT / "lib/gbif-extra.json").read_text())
    sess = ort.InferenceSession(str(ROOT / "public/model/birdnet.onnx"))
    cache_p = DATA / "gbif-truth.json"
    cache = json.loads(cache_p.read_text()) if cache_p.exists() else {}
    audio_dir = DATA / "xc"
    audio_dir.mkdir(parents=True, exist_ok=True)
    # 途中の結果（録音ごと）を保存しておき、やり直すときは使い回す
    part_p = DATA / "eval-partial.json"
    done = {r["id"]: r for r in json.loads(part_p.read_text())} if part_p.exists() else {}
    rows = []
    for region, query in [("japan", f"grp:birds cnt:japan since:{SINCE}"), ("world", f"grp:birds q:A since:{SINCE}")]:
        recs = pick(xc_search(query, key, LIMITS[region]), LIMITS[region])
        print(f"{region}: {len(recs)} 件", flush=True)
        for r in recs:
            if region == "world" and (r.get("cnt") or "").lower() == "japan":
                continue
            if r["id"] in done:
                rows.append(done[r["id"]])
                continue
            truth = f"{r['gen']} {r['sp']}"
            path = audio_dir / f"XC{r['id']}.mp3"
            if not path.exists() and not download(r["file"] if r["file"].startswith("http") else f"https:{r['file']}", path):
                continue
            try:
                scores = classify(sess, decode(path))
            except subprocess.CalledProcessError:
                continue
            lat, lon, month = float(r["lat"]), float(r.get("lon") or r.get("lng")), int(r["date"][5:7])
            counts = gbif_counts(lat, lon, month)
            order = np.argsort(-scores)[:200]
            def recs(sci: str) -> int:
                ks = ([keys[sci]] if sci in keys else []) + extra.get(sci, [])
                return sum(counts.get(k, 0) for k in ks)

            top = [{"sci": labels[i][0], "group": labels[i][3], "score": round(float(scores[i]), 4), "gbif": keys.get(labels[i][0]), "extra": extra.get(labels[i][0], []), "records": recs(labels[i][0])} for i in order]
            rows.append({"id": r["id"], "region": region, "truth": truth, "truthKey": gbif_match(truth, cache), "lat": lat, "lon": lon, "month": month, "lic": r.get("lic", ""), "rec": r.get("rec", ""), "top": top})
            done[r["id"]] = rows[-1]
            part_p.write_text(json.dumps(list(done.values()), ensure_ascii=False))
            cache_p.write_text(json.dumps(cache))
            print(".", end="", flush=True)
        print()
    cache_p.write_text(json.dumps(cache))
    RUN.write_text(json.dumps({"ranAt": time.strftime("%Y-%m-%d"), "rows": rows}, ensure_ascii=False))
    return rows


def ranks(row: dict) -> dict[str, int | None]:
    """正解が何位か（3つの並べ方ごと）。見つからなければ None"""
    def is_truth(t: dict) -> bool:
        return t["sci"] == row["truth"] or (row["truthKey"] is not None and (t["gbif"] == row["truthKey"] or row["truthKey"] in t.get("extra", [])))

    lists = {
        "raw": row["top"],
        "birds": [t for t in row["top"] if t["group"] == "Aves"],
        "gbif": [t for t in row["top"] if t["group"] == "Aves" and ((t["gbif"] is None and not t.get("extra")) or t["records"] > 0)],
    }
    out = {}
    for k, lst in lists.items():
        out[k] = next((i + 1 for i, t in enumerate(lst) if is_truth(t)), None)
    return out


def report(rows: list[dict], ran_at: str) -> None:
    names = {"raw": "絞り込みなし", "birds": "鳥だけ", "gbif": "鳥だけ＋GBIF で絞り込み"}
    L = ["# Day 12 の評価結果", "", f"- 実行：{ran_at}", f"- 録音：xeno-canto の、{SINCE} 以降に登録された鳥の録音（BirdNET+ V3.0 の xeno-canto の学習データは 2026-01-06 まで）。1種{PER_SPECIES}件まで", ""]
    for region, title in [("japan", "日本の録音"), ("world", "世界の録音（日本を除く、品質 A）"), (None, "合わせて")]:
        rs = [r for r in rows if region is None or r["region"] == region]
        if not rs:
            continue
        rk = [ranks(r) for r in rs]
        L += [f"## {title}（{len(rs)} 件・{len({r['truth'] for r in rs})} 種）", "", "| 並べ方 | 1位が正解 | 上位5位に正解 |", "| --- | --- | --- |"]
        for k, nm in names.items():
            t1 = sum(1 for x in rk if x[k] == 1)
            t5 = sum(1 for x in rk if x[k] is not None and x[k] <= 5)
            L.append(f"| {nm} | {t1} / {len(rs)}（{round(100 * t1 / len(rs))}%） | {t5} / {len(rs)}（{round(100 * t5 / len(rs))}%） |")
        lost = [r for r, x in zip(rs, rk) if x["birds"] == 1 and x["gbif"] != 1]
        L += ["", f"- 絞り込みで1位の正解を外してしまった：{len(lost)} 件" + (f"（{', '.join(f'XC{r['id']} {r['truth']}' for r in lost[:8])}）" if lost else ""), ""]
    MARK = "<!-- ここから下は手で書いた部分（pnpm eval で作り直しても残る） -->"
    p = ROOT / "eval" / "RESULTS.md"
    prev = p.read_text() if p.exists() else ""
    hand = prev[prev.index(MARK) :] if MARK in prev else f"{MARK}\n\n## 気づいたこと\n\n（結果を見て書く）\n"
    p.write_text("\n".join(L) + "\n" + hand)
    print("\n".join(L))


if __name__ == "__main__":
    if "--reuse" in sys.argv and RUN.exists():
        j = json.loads(RUN.read_text())
        report(j["rows"], j["ranAt"])
    else:
        rows = run()
        report(rows, time.strftime("%Y-%m-%d"))
