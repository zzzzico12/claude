"""奥の層を作る：手前のもの（人・柱など）を取り除いた「その後ろの景色」の奥行きと絵

1. 奥の層の奥行き：まわり（横に広く、縦に狭く）のいちばん遠い値。地面のように下へなめらかに近づくところは残す
2. 手前のもの：元の奥行きが、奥の層よりはっきり近いところ（＝中へ歩いたとき、その後ろが見えるところ）
3. 手前のものに隠れたところを、AI（LaMa、Apache 2.0）で描き足す

4. 深い層：奥の層から、まわりより近いものをもう一度取り除いて描き足し、絵の外（まわり）にも少しずつ描き足す（中へ深く歩いたとき・見回したときに見える）

prepare.py のあとに動かす。出力：public/paintings/<id>-back.jpg・<id>-back-depth.png（奥の層）、<id>-deep.jpg・<id>-deep-depth.png（深い層）、
paintings.json の deep（絵の外の広さ）
"""

from __future__ import annotations

import json
import time
import urllib.request
from pathlib import Path

import numpy as np
import onnxruntime as ort
from PIL import Image, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
OUT = ROOT / "public" / "paintings"
MODEL_URL = "https://huggingface.co/Carve/LaMa-ONNX/resolve/main/lama_fp32.onnx"
UA = "advent-calendar-demo/walk-into-painting (non-commercial; https://github.com/zzzzico12/claude)"
SIZE = 512  # LaMa（この ONNX）の入力の大きさ

# 手前のものを見つける決まり（src/viewer.ts と同じ考え方。奥行きは 0〜1、近いほど大きい）
RX, RY = 0.16, 0.015  # まわりを見る広さ（絵の幅・高さに対する割合）
BLUR = 0.02  # 奥の層の奥行きをなめらかにする
FG = 0.08  # 奥の層よりこれだけ近ければ、手前のもの
STEPS = 3  # 深い層：絵の外を何回に分けて広げるか
GROW = 6  # 手前のものの縁を、奥行きの画像（512px）で何 px 広げるか
TILE_MAX = 0.55  # タイルで描き足し直すのは、タイルの中で描き足すところがこれ以下のとき
PAD = 0.2  # 深い層：絵の外に描き足す広さ（長い辺に対する割合、上下左右それぞれ）


def shift_min(a: np.ndarray, r: int, axis: int) -> np.ndarray:
    """axis の向きに ±r の中の最小"""
    out = a.copy()
    n = a.shape[axis]
    for k in range(1, r + 1):
        if k >= n:
            break
        sl_a = [slice(None)] * 2
        sl_b = [slice(None)] * 2
        sl_a[axis], sl_b[axis] = slice(k, None), slice(None, -k)
        out[tuple(sl_a)] = np.minimum(out[tuple(sl_a)], a[tuple(sl_b)])
        out[tuple(sl_b)] = np.minimum(out[tuple(sl_b)], a[tuple(sl_a)])
    return out


def box(a: np.ndarray, r: int) -> np.ndarray:
    """箱型のぼかし（端は、端の値をのばす）"""
    if r <= 0:
        return a
    p = np.pad(a, r, mode="edge")
    c = np.cumsum(np.cumsum(p, 0), 1)
    c = np.pad(c, ((1, 0), (1, 0)))
    k = 2 * r + 1
    s = c[k:, k:] - c[:-k, k:] - c[k:, :-k] + c[:-k, :-k]
    return s / (k * k)


def split(disp: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    h, w = disp.shape
    back = shift_min(shift_min(disp, round(w * RX), 1), max(1, round(h * RY)), 0)
    back = np.minimum(box(back, round(w * BLUR)), disp)
    mask = (disp - back) > FG
    # 縁も含める（手前のものの縁の色が、奥の層に人の形の影として残らないように。奥行きの境目は数 px なだらかなので、広めに）
    mask = box(mask.astype(np.float32), GROW) > 0.01
    return back, mask


def main() -> None:
    model = DATA / "lama.onnx"
    if not model.exists():
        print("取得：LaMa（ONNX、208MB）", flush=True)
        req = urllib.request.Request(MODEL_URL, headers={"User-Agent": UA})
        with urllib.request.urlopen(req, timeout=600) as r:
            model.write_bytes(r.read())
    sess = ort.InferenceSession(str(model))
    names = [i.name for i in sess.get_inputs()]
    paintings = json.loads((OUT / "paintings.json").read_text())
    for p in paintings:
        t0 = time.time()
        pid = p["id"]
        photo = Image.open(OUT / f"{pid}.jpg").convert("RGB")
        disp = np.asarray(Image.open(OUT / f"{pid}-depth.png").convert("L"), dtype=np.float32) / 255

        # 奥の層：手前のもの（まわりより近いところ）を取り除く
        back, mask = split(disp)
        save_depth(back, OUT / f"{pid}-back-depth.png")
        back_img = lama(sess, names, photo, mask)
        back_img.save(OUT / f"{pid}-back.jpg", quality=82, optimize=True)

        # 深い層：奥の層から、まわりより近いものをもう一度取り除き（地面は残る）、絵の外（まわり）にも描き足す
        back2, mask2 = split(back)
        mask2 = mask2 & ~mask  # 奥の層ですでに描き足したところは、そのまま（描き足しの描き足しはぼやけるため）
        mask2 = grow(mask2)
        W, H = photo.size
        deep_core = lama(sess, names, back_img, mask2)
        # 絵の外：少しずつ（STEPS 回に分けて）外へ広げる。一度に広く描き足すと、灰色のもやになるため
        P = round(PAD * max(W, H))
        cur = deep_core
        done = 0
        for k in range(STEPS):
            step = round(P * (k + 1) / STEPS) - done
            nw, nh = cur.width + 2 * step, cur.height + 2 * step
            ext = Image.new("RGB", (nw, nh))
            # 端の色をのばしておく（LaMa の手がかり）
            ext.paste(cur.resize((nw, nh), Image.BICUBIC).filter(ImageFilter.GaussianBlur(8)), (0, 0))
            ext.paste(cur, (step, step))
            m = np.ones((nh, nw), dtype=bool)
            m[step + 2 : step + cur.height - 2, step + 2 : step + cur.width - 2] = False
            cur = lama(sess, names, ext, m)
            done += step
        deep_img = cur
        deep_img.thumbnail((1800, 1800), Image.LANCZOS)
        deep_img.save(OUT / f"{pid}-deep.jpg", quality=80, optimize=True)
        # 深い層の奥行き：見えているところ（奥の層の t より奥）はそのまま、ほかはまわりからなめらかにつなぐ（t より手前には出さない）
        dh, dw = disp.shape
        px, py = round(P / W * dw), round(P / H * dh)
        d_ext = np.zeros((dh + 2 * py, dw + 2 * px), dtype=np.float32)
        k_ext = np.zeros_like(d_ext, dtype=bool)
        d_ext[py : py + dh, px : px + dw] = np.where(mask2, back2, back)
        k_ext[py : py + dh, px : px + dw] = True
        # 絵の外の奥行き：端の値をなめらかにのばす
        deep = np.where(k_ext, d_ext, box(push_pull(d_ext, k_ext), 6))
        save_depth(deep, OUT / f"{pid}-deep-depth.png")
        # 画面で使う：絵の外の広さ（元の絵の幅・高さに対する割合）
        p["deep"] = {"padX": round(P / W, 4), "padY": round(P / H, 4)}
        print(f"{p['ja']}：手前のもの {mask.mean() * 100:.0f}%、深い層で描き足すところ {mask2.mean() * 100:.0f}%（{time.time() - t0:.1f}秒）", flush=True)
    (OUT / "paintings.json").write_text(json.dumps(paintings, ensure_ascii=False, indent=1))


def save_depth(d: np.ndarray, path: Path) -> None:
    Image.fromarray((np.clip(d, 0, 1) * 255).round().astype(np.uint8)).save(path, optimize=True)


def grow(m: np.ndarray, r: int = 3) -> np.ndarray:
    return box(m.astype(np.float32), r) > 0.01


def lama(sess: ort.InferenceSession, names: list[str], photo: Image.Image, mask: np.ndarray) -> Image.Image:
    """mask（True）のところを描き足す。全体を 512 で描き足して全体のつながりを決めてから、元の大きさのタイル（512）で描き足し直して細かくする"""
    coarse = lama_whole(sess, names, photo, mask)
    m_full = np.asarray(Image.fromarray(mask.astype(np.uint8) * 255).resize(photo.size, Image.BILINEAR)) > 127
    return lama_tiles(sess, names, photo, m_full, coarse)


def run(sess: ort.InferenceSession, names: list[str], img: np.ndarray, m: np.ndarray) -> np.ndarray:
    """LaMa を1回。img は 512×512×3（0〜255）、m は 512×512（True が描き足すところ）"""
    x = img.astype(np.float32).transpose(2, 0, 1)[None] / 255
    y = sess.run(None, {names[0]: x, names[1]: m.astype(np.float32)[None, None]})[0][0]
    if y.max() <= 1.5:  # 0〜1 で返るモデルもある
        y = y * 255
    return np.clip(y.transpose(1, 2, 0), 0, 255)


def lama_tiles(sess: ort.InferenceSession, names: list[str], photo: Image.Image, m: np.ndarray, coarse: Image.Image) -> Image.Image:
    """元の大きさのまま、512 のタイル（半分ずつ重ねる）で描き足し直す。タイルの中で描き足すところが多すぎるとき（TILE_MAX より多い）は、
    まわりの手がかりが少なく、ばらばらの絵になるので、全体で描き足したもの（coarse）を使う。タイルの重なりは、真ん中ほど重く混ぜる"""
    W, H = photo.size
    src = np.asarray(photo, dtype=np.float32)
    acc = np.zeros((H, W, 3), dtype=np.float32)
    wsum = np.zeros((H, W), dtype=np.float32)
    win = np.outer(np.hanning(SIZE + 2)[1:-1], np.hanning(SIZE + 2)[1:-1]).astype(np.float32)
    stride = SIZE // 2
    xs = list(range(0, max(1, W - SIZE) + 1, stride)) or [0]
    ys = list(range(0, max(1, H - SIZE) + 1, stride)) or [0]
    if xs[-1] + SIZE < W:
        xs.append(W - SIZE)
    if ys[-1] + SIZE < H:
        ys.append(H - SIZE)
    n = 0
    for y0 in ys:
        for x0 in xs:
            if W < SIZE or H < SIZE:
                break
            mt = m[y0 : y0 + SIZE, x0 : x0 + SIZE]
            frac = mt.mean()
            if frac == 0 or frac > TILE_MAX:
                continue
            out = run(sess, names, src[y0 : y0 + SIZE, x0 : x0 + SIZE], mt)
            acc[y0 : y0 + SIZE, x0 : x0 + SIZE] += out * win[..., None]
            wsum[y0 : y0 + SIZE, x0 : x0 + SIZE] += win
            n += 1
    c = np.asarray(coarse, dtype=np.float32)
    w0 = 0.05  # タイルの重みが小さいところは、全体で描き足したものに寄せる
    fine = (acc + c * w0) / (wsum + w0)[..., None]
    alpha = Image.fromarray(m.astype(np.uint8) * 255).filter(ImageFilter.GaussianBlur(2))
    a = np.asarray(alpha, dtype=np.float32)[..., None] / 255
    res = src * (1 - a) + fine * a
    return Image.fromarray(np.clip(res, 0, 255).astype(np.uint8))


def lama_whole(sess: ort.InferenceSession, names: list[str], photo: Image.Image, mask: np.ndarray) -> Image.Image:
    """mask（True）のところを LaMa で描き足し、元の絵に重ねる。LaMa は 512×512 だけなので、縦横を引き伸ばして入れ、元の比率に戻す"""
    x = np.asarray(photo.resize((SIZE, SIZE), Image.BICUBIC), dtype=np.float32).transpose(2, 0, 1)[None] / 255
    m_img = Image.fromarray(mask.astype(np.uint8) * 255)
    m = (np.asarray(m_img.resize((SIZE, SIZE), Image.BILINEAR), dtype=np.float32) > 127).astype(np.float32)[None, None]
    y = sess.run(None, {names[0]: x, names[1]: m})[0][0]
    if y.max() <= 1.5:  # 0〜1 で返るモデルもある
        y = y * 255
    filled = Image.fromarray(np.clip(y.transpose(1, 2, 0), 0, 255).astype(np.uint8)).resize(photo.size, Image.BICUBIC)
    # 描き足したところだけを、元の絵に重ねる（境目は少しぼかす）
    alpha = m_img.resize(photo.size, Image.BILINEAR).filter(ImageFilter.GaussianBlur(2))
    return Image.composite(filled, photo, alpha)


def push_pull(v: np.ndarray, known: np.ndarray) -> np.ndarray:
    """わからないところを、まわりのわかっているところからなめらかに埋める（粗い段から順に）"""
    w = known.astype(np.float32)
    vw = v * w
    if min(v.shape) <= 2:
        mean = vw.sum() / max(w.sum(), 1e-6)
        return np.where(known, v, mean)
    h, wd = v.shape
    H2, W2 = (h + 1) // 2 * 2, (wd + 1) // 2 * 2
    pv = np.pad(vw, ((0, H2 - h), (0, W2 - wd)))
    pw = np.pad(w, ((0, H2 - h), (0, W2 - wd)))
    sv = pv.reshape(H2 // 2, 2, W2 // 2, 2).sum((1, 3))
    sw = pw.reshape(H2 // 2, 2, W2 // 2, 2).sum((1, 3))
    coarse = push_pull(np.where(sw > 0, sv / np.maximum(sw, 1e-6), 0), sw > 0)
    up = np.asarray(Image.fromarray(coarse.astype(np.float32), mode="F").resize((wd, h), Image.BILINEAR))
    return np.where(known, v, up)


if __name__ == "__main__":
    main()
