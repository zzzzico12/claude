"""絵をベクトルにする（pnpm prepare-data の2つめ）

公開済みの画像のモデル2つで、1枚ずつベクトルにする（onnxruntime、手元の CPU）
- CLIP ViT-B/32（OpenAI、MIT。Xenova の ONNX 版の画像のほう）：512次元。何が描いてあるか（主題・雰囲気）に強い
- DINOv2 small（Meta、Apache 2.0。Xenova の ONNX 版）：384次元（最初のトークン CLS）。形・構図・質感に強い
どちらも、絵の端を切らないように、絵全体を 224×224 に縮める（真ん中を切り抜くと構図が変わるので）。縦横の比は少しゆがむ

出力：public/data/works.json（画面で使う作品の一覧）、public/data/<model>.bin（ベクトル。長さ1にして int8 に。1点 512・384 バイト）
"""

from __future__ import annotations

import json
import time
import urllib.request
from pathlib import Path

import numpy as np
import onnxruntime as ort
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
OUT = ROOT / "public" / "data"
UA = "advent-calendar-demo/similar-artwork-search (non-commercial; https://github.com/zzzzico12/claude)"

MODELS = {
    "clip": {
        "url": "https://huggingface.co/Xenova/clip-vit-base-patch32/resolve/main/onnx/vision_model.onnx",
        "mean": [0.48145466, 0.4578275, 0.40821073],
        "std": [0.26862954, 0.26130258, 0.27577711],
        "output": "image_embeds",
    },
    "dino": {
        "url": "https://huggingface.co/Xenova/dinov2-small/resolve/main/onnx/model.onnx",
        "mean": [0.485, 0.456, 0.406],
        "std": [0.229, 0.224, 0.225],
        "output": "last_hidden_state",  # [1, 1+パッチ, 384] の最初（CLS）を使う
    },
}
SIZE = 224


def model_path(name: str) -> Path:
    p = DATA / f"{name}.onnx"
    if not p.exists():
        print(f"取得：{name}", flush=True)
        req = urllib.request.Request(MODELS[name]["url"], headers={"User-Agent": UA})
        with urllib.request.urlopen(req, timeout=600) as r:
            p.write_bytes(r.read())
    return p


def prep(path: Path, mean: list[float], std: list[float]) -> np.ndarray:
    im = Image.open(path).convert("RGB").resize((SIZE, SIZE), Image.BICUBIC)
    x = (np.asarray(im, dtype=np.float32) / 255 - np.array(mean, dtype=np.float32)) / np.array(std, dtype=np.float32)
    return x.transpose(2, 0, 1)


def embed(name: str, ids: list[str]) -> np.ndarray:
    m = MODELS[name]
    sess = ort.InferenceSession(str(model_path(name)))
    inp = sess.get_inputs()[0].name
    outs = [o.name for o in sess.get_outputs()]
    out_name = m["output"] if m["output"] in outs else outs[0]
    vecs = []
    t0 = time.time()
    for i in range(0, len(ids), 16):
        batch = np.stack([prep(DATA / "images" / f"{x}.jpg", m["mean"], m["std"]) for x in ids[i : i + 16]])
        y = sess.run([out_name], {inp: batch})[0]
        if y.ndim == 3:
            y = y[:, 0, :]  # CLS
        vecs.append(y)
    v = np.concatenate(vecs).astype(np.float32)
    v /= np.linalg.norm(v, axis=1, keepdims=True)
    print(f"{name}：{v.shape[0]:,} 点 × {v.shape[1]} 次元（{time.time() - t0:.0f}秒）", flush=True)
    return v


def main() -> None:
    src = json.loads((DATA / "works.json").read_text())
    works = [w for w in src["works"] if (DATA / "images" / f"{w['id']}.jpg").exists()]
    ids = [w["id"] for w in works]
    OUT.mkdir(parents=True, exist_ok=True)
    dims = {}
    for name in MODELS:
        v = embed(name, ids)
        np.save(DATA / f"{name}.npy", v)  # 評価用（float）
        # 画面用：長さ1のベクトルを 127 倍して int8 に（似ている度合い＝内積 ÷ 127²）
        (OUT / f"{name}.bin").write_bytes(np.clip(np.round(v * 127), -127, 127).astype(np.int8).tobytes())
        dims[name] = int(v.shape[1])
    creators = src["creators"]
    movements = src["movements"]

    def name_of(q: str) -> dict:
        c = creators.get(q, {})
        return {"en": c.get("en"), "ja": c.get("ja")}

    slim = []
    for w in works:
        mv = sorted(set(w["workMovements"]) | {m for c in w["creators"] for m in creators.get(c, {}).get("movements", [])})
        slim.append(
            {
                "id": w["id"],
                "museum": w["museum"],
                "title": w["title"],
                "artist": w["artist"],
                "date": w["date"],
                "image": w["image"],
                "url": w["url"],
                "wikidata": w["wikidata"],
                "creators": w["creators"],
                "movements": mv,
            }
        )
    used = {m for w in slim for m in w["movements"]}
    out = {
        "dims": dims,
        "museums": src["museums"],
        "works": slim,
        "creators": {q: name_of(q) for q in sorted({c for w in slim for c in w["creators"]})},
        "movements": {q: movements.get(q, {}) for q in sorted(used)},
        "collectedAt": src["collectedAt"],
    }
    (OUT / "works.json").write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")))
    size = sum(p.stat().st_size for p in OUT.iterdir())
    print(f"public/data：{len(slim):,} 点、{size / 1e6:.1f}MB", flush=True)


if __name__ == "__main__":
    main()
