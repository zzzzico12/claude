"""名画を取り、奥行きを推定して、画面で使う画像を作る（uv run python scripts/prepare.py）

- 画像：シカゴ美術館（AIC、IIIF）とメトロポリタン美術館（Met）の CC0 の画像。長い辺 1600px の JPEG に
- 奥行き：Depth Anything V2 Small（Apache 2.0）の ONNX（Hugging Face の onnx-community、99MB）を onnxruntime で動かす。
  出力は「近いほど大きい」相対的な値。0〜1 に直し、画面用に 8bit の PNG（長い辺 512px）、評価用に float の .npy（data/）
- 作品の説明（題名・作者・年・美術館の説明）：public/paintings/paintings.json
"""

from __future__ import annotations

import html
import io
import json
import re
import time
import urllib.request
from pathlib import Path

import numpy as np
import onnxruntime as ort
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
OUT = ROOT / "public" / "paintings"
UA = "advent-calendar-demo/walk-into-painting (non-commercial; https://github.com/zzzzico12/claude)"
MODEL_URL = "https://huggingface.co/onnx-community/depth-anything-v2-small/resolve/main/onnx/model.onnx"

# 作品（和名は手で書いた。番号は美術館の作品の番号）
# crop：版画のまわりの紙の余白を切る（左・上・右・下の割合）。余白まで立体になると、中へ歩いたときに紙の切れ端が浮いて見えるため
#       亀戸梅屋舗と神奈川沖浪裏は、紙の色を数えて決めた。大はしあたけの夕立は、紙と絵の色が近いので目で決めた
PAINTINGS = [
    {"id": "caillebotte-paris-street", "museum": "aic", "objectId": 20684, "ja": "パリの通り、雨", "artistJa": "ギュスターヴ・カイユボット"},
    {"id": "van-gogh-bedroom", "museum": "aic", "objectId": 28560, "ja": "寝室", "artistJa": "フィンセント・ファン・ゴッホ"},
    {"id": "bruegel-harvesters", "museum": "met", "objectId": 435809, "ja": "穀物の収穫", "artistJa": "ピーテル・ブリューゲル（父）"},
    {"id": "hokusai-great-wave", "museum": "aic", "objectId": 24645, "ja": "冨嶽三十六景 神奈川沖浪裏", "artistJa": "葛飾北斎", "crop": [0.041, 0.023, 0.019, 0.022]},
    {"id": "hiroshige-sudden-shower", "museum": "aic", "objectId": 64447, "ja": "名所江戸百景 大はしあたけの夕立", "artistJa": "歌川広重", "crop": [0.092, 0.064, 0.068, 0.062]},
    {"id": "hiroshige-plum-garden", "museum": "aic", "objectId": 26577, "ja": "名所江戸百景 亀戸梅屋舗", "artistJa": "歌川広重", "crop": [0.059, 0.063, 0.05, 0.026]},
]


def get(url: str, aic: bool = False) -> bytes:
    headers = {"User-Agent": UA}
    if aic:
        headers["AIC-User-Agent"] = UA  # AIC の API の決まり（付けないと画像が 403 になった）
    with urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=120) as r:
        return r.read()


def text_of(h: str | None) -> str:
    return re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", " ", h or ""))).strip()


def fetch(p: dict) -> tuple[Image.Image, dict]:
    if p["museum"] == "aic":
        fields = "id,title,artist_title,artist_display,date_display,medium_display,dimensions,description,image_id,is_public_domain,credit_line,place_of_origin"
        d = json.loads(get(f"https://api.artic.edu/api/v1/artworks/{p['objectId']}?fields={fields}", aic=True))["data"]
        assert d["is_public_domain"], p["id"]
        img = Image.open(io.BytesIO(get(f"https://www.artic.edu/iiif/2/{d['image_id']}/full/1686,/0/default.jpg", aic=True)))
        meta = {
            "title": d["title"],
            "artist": d.get("artist_title") or d.get("artist_display", ""),
            "date": d.get("date_display", ""),
            "medium": d.get("medium_display", ""),
            "place": d.get("place_of_origin", ""),
            "description": text_of(d.get("description"))[:1500],
            "museum": "The Art Institute of Chicago",
            "url": f"https://www.artic.edu/artworks/{p['objectId']}",
            "license": "CC0",
        }
    else:
        d = json.loads(get(f"https://collectionapi.metmuseum.org/public/collection/v1/objects/{p['objectId']}"))
        assert d["isPublicDomain"], p["id"]
        img = Image.open(io.BytesIO(get(d["primaryImage"])))
        meta = {
            "title": d["title"],
            "artist": d.get("artistDisplayName", ""),
            "date": d.get("objectDate", ""),
            "medium": d.get("medium", ""),
            "place": d.get("country") or d.get("culture") or "",
            "description": "",
            "museum": "The Metropolitan Museum of Art",
            "url": d.get("objectURL", ""),
            "license": "CC0",
        }
    return img.convert("RGB"), meta


def depth(sess: ort.InferenceSession, img: Image.Image) -> np.ndarray:
    """Depth Anything V2：短い辺を 518px（14 の倍数）にして入れる。出力は近いほど大きい値"""
    w, h = img.size
    s = 518 / min(w, h)
    W, H = int(round(w * s / 14)) * 14, int(round(h * s / 14)) * 14
    x = np.asarray(img.resize((W, H), Image.BICUBIC), dtype=np.float32) / 255.0
    x = (x - np.array([0.485, 0.456, 0.406], dtype=np.float32)) / np.array([0.229, 0.224, 0.225], dtype=np.float32)
    x = x.transpose(2, 0, 1)[None]
    d = sess.run(None, {sess.get_inputs()[0].name: x})[0][0]
    d = (d - d.min()) / max(1e-6, d.max() - d.min())
    return d.astype(np.float32)


def main() -> None:
    DATA.mkdir(exist_ok=True)
    OUT.mkdir(parents=True, exist_ok=True)
    model = DATA / "depth-anything-v2-small.onnx"
    if not model.exists():
        print("取得：Depth Anything V2 Small（ONNX）", flush=True)
        model.write_bytes(get(MODEL_URL))
    sess = ort.InferenceSession(str(model))
    out = []
    for p in PAINTINGS:
        img, meta = fetch(p)
        time.sleep(1)
        if "crop" in p:
            l, t, r, b = p["crop"]
            img = img.crop((round(l * img.width), round(t * img.height), round((1 - r) * img.width), round((1 - b) * img.height)))
        big = img.copy()
        big.thumbnail((1600, 1600), Image.LANCZOS)
        big.save(OUT / f"{p['id']}.jpg", quality=82, optimize=True)
        t0 = time.time()
        d = depth(sess, img)
        np.save(DATA / f"{p['id']}-depth.npy", d)
        dm = Image.fromarray((d * 255).astype(np.uint8))
        dm = dm.resize((round(512 * img.width / max(img.size)), round(512 * img.height / max(img.size))), Image.BICUBIC)
        dm.save(OUT / f"{p['id']}-depth.png", optimize=True)
        out.append({**{k: p[k] for k in ("id", "museum", "objectId", "ja", "artistJa")}, **meta, "width": big.width, "height": big.height})
        print(f"{p['ja']}：{big.width}×{big.height}、奥行き {d.shape[1]}×{d.shape[0]}（{time.time() - t0:.1f}秒）", flush=True)
    (OUT / "paintings.json").write_text(json.dumps(out, ensure_ascii=False, indent=1))


if __name__ == "__main__":
    main()
