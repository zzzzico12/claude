"""評価（pnpm eval の2つめ）：アップロードした絵で探すとき、ブラウザで使う軽いモデルで大丈夫か

ブラウザでは、元のモデル（CLIP 352MB・DINOv2 89MB）は重すぎるので、int8 に軽くした版（89MB・25MB）を使う。
作品の一覧のベクトルは元のモデルで作ってあるので、
1. 軽い版で作ったベクトルが、元のベクトルとどれだけ同じか（同じ絵どうしの似ている度合い、自分が1位になる割合、上位10件の重なり）
2. 写真に撮ったときのような変化（少し傾ける・端を切る・明るさ・色合い・ぼかし・JPEG の劣化）を加えた絵を軽い版でベクトルにして、元の絵が何位に来るか
を数える。出力：eval/RESULTS.md の「アップロードした絵で探す」の節（ここから下の手書き部分は残す）
"""

from __future__ import annotations

import io
import random
import time
import urllib.request
from pathlib import Path

import numpy as np
import onnxruntime as ort
from PIL import Image, ImageEnhance, ImageFilter

from embed import DATA, MODELS, ROOT, SIZE, UA

# ブラウザ（src/upload.ts）と同じファイル。リビジョンを固定する
QUANT = {
    "clip": "https://huggingface.co/Xenova/clip-vit-base-patch32/resolve/6b7c523703ae26e39be4b03774966f8571c7f523/onnx/vision_model_quantized.onnx",
    "dino": "https://huggingface.co/Xenova/dinov2-small/resolve/c2bb04a51fab207c420665f1946016107bffc701/onnx/model_quantized.onnx",
}
N_PERTURB = 600
SEED = 14
BEGIN = "<!-- upload:begin -->"
END = "<!-- upload:end -->"


def quant_path(name: str) -> Path:
    p = DATA / f"{name}_q.onnx"
    if not p.exists():
        req = urllib.request.Request(QUANT[name], headers={"User-Agent": UA})
        with urllib.request.urlopen(req, timeout=600) as r:
            p.write_bytes(r.read())
    return p


def to_input(im: Image.Image, name: str) -> np.ndarray:
    m = MODELS[name]
    im = im.convert("RGB").resize((SIZE, SIZE), Image.BICUBIC)
    x = (np.asarray(im, dtype=np.float32) / 255 - np.array(m["mean"], dtype=np.float32)) / np.array(m["std"], dtype=np.float32)
    return x.transpose(2, 0, 1)


def run(sess: ort.InferenceSession, name: str, ims: list[Image.Image]) -> np.ndarray:
    inp = sess.get_inputs()[0].name
    outs = [o.name for o in sess.get_outputs()]
    out = MODELS[name]["output"] if MODELS[name]["output"] in outs else outs[0]
    vs = []
    for i in range(0, len(ims), 16):
        y = sess.run([out], {inp: np.stack([to_input(im, name) for im in ims[i : i + 16]])})[0]
        vs.append(y[:, 0, :] if y.ndim == 3 else y)
    v = np.concatenate(vs).astype(np.float32)
    return v / np.linalg.norm(v, axis=1, keepdims=True)


def perturb(im: Image.Image, rng: random.Random) -> Image.Image:
    """スマホで絵を撮ったときのような変化"""
    w, h = im.size
    im = im.rotate(rng.uniform(-4, 4), resample=Image.BICUBIC, expand=False, fillcolor=(235, 232, 225))
    dx, dy = int(w * rng.uniform(0, 0.08)), int(h * rng.uniform(0, 0.08))
    im = im.crop((dx, dy, w - int(w * rng.uniform(0, 0.08)), h - int(h * rng.uniform(0, 0.08))))
    im = ImageEnhance.Brightness(im).enhance(rng.uniform(0.8, 1.2))
    im = ImageEnhance.Color(im).enhance(rng.uniform(0.8, 1.2))
    im = im.filter(ImageFilter.GaussianBlur(rng.uniform(0, 1.2)))
    buf = io.BytesIO()
    im.save(buf, "JPEG", quality=rng.randint(40, 80))
    return Image.open(io.BytesIO(buf.getvalue()))


def rank_of(sims: np.ndarray, i: int) -> int:
    return int((sims > sims[i]).sum()) + 1


def main() -> None:
    import json

    works = json.loads((ROOT / "public" / "data" / "works.json").read_text())["works"]
    ids = [w["id"] for w in works]
    rng = random.Random(SEED)
    sample = sorted(rng.sample(range(len(ids)), N_PERTURB))
    L = [BEGIN, "## アップロードした絵で探す：ブラウザで使う軽いモデル（int8）で大丈夫か", ""]
    L += [
        f"- 1〜3：全 {len(ids):,}点を、軽いモデルでベクトルにし直して、元のモデルのベクトル（画面の一覧）の中で探した",
        f"- 4：{N_PERTURB}点を選び、スマホで撮ったような変化（±4°傾ける・端を 0〜8% 切る・明るさと色の濃さ ±20%・少しぼかす・JPEG 画質 40〜80）を加えてから、軽いモデルで探した。元の絵が何位に来たか",
        "",
        "| モデル | 1. 同じ絵どうしの似ている度合い（平均・最小） | 2. 元の絵が1位 | 3. 上位10件の重なり | 4. 撮ったような絵：元の絵が1位 | 4. 10位以内 | 4. 順位の中央値 |",
        "| --- | --- | --- | --- | --- | --- | --- |",
    ]
    for name in ("clip", "dino"):
        t0 = time.time()
        base = np.load(DATA / f"{name}.npy")
        sess = ort.InferenceSession(str(quant_path(name)))
        ims = [Image.open(DATA / "images" / f"{x}.jpg") for x in ids]
        q = run(sess, name, ims)
        self_sim = (q * base).sum(1)
        S = q @ base.T  # 軽い版の質問 × 元の一覧
        top1 = float(np.mean([S[i].argmax() == i for i in range(len(ids))]))
        B = base @ base.T
        np.fill_diagonal(B, -np.inf)
        S2 = S.copy()
        np.fill_diagonal(S2, -np.inf)
        a = np.argsort(-B, axis=1)[:, :10]
        b = np.argsort(-S2, axis=1)[:, :10]
        overlap = float(np.mean([len(set(a[i]) & set(b[i])) / 10 for i in range(len(ids))]))
        prng = random.Random(SEED)
        pq = run(sess, name, [perturb(ims[i].convert("RGB"), prng) for i in sample])
        ranks = np.array([rank_of(pq[k] @ base.T, i) for k, i in enumerate(sample)])
        L.append(
            f"| {'CLIP' if name == 'clip' else 'DINOv2'} | {self_sim.mean():.3f}・{self_sim.min():.3f} | {top1 * 100:.1f}% | {overlap * 100:.0f}% | {(ranks == 1).mean() * 100:.0f}% | {(ranks <= 10).mean() * 100:.0f}% | {np.median(ranks):.0f}位 |"
        )
        print(L[-1], f"（{time.time() - t0:.0f}秒）", flush=True)
    L += ["", END]

    out = ROOT / "eval" / "RESULTS.md"
    s = out.read_text()
    block = "\n".join(L)
    if BEGIN in s:
        s = s[: s.index(BEGIN)] + block + s[s.index(END) + len(END) :]
    else:
        mark = "<!-- ここから下は手で書いた部分"
        k = s.index(mark) if mark in s else len(s)
        s = s[:k] + block + "\n\n" + s[k:]
    out.write_text(s)


if __name__ == "__main__":
    main()
