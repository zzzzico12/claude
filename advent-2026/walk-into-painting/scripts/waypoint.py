"""歩く途中の場所（中継点）から見た絵を作り、もう一度描き足す

画面（src/viewer.ts）と同じ3D空間を Python で作り、奥へ歩いた先（中継点）から見た絵を描く。
そこから見ると穴があくところ（手前のものの裏・絵の外）と、引き伸ばされて粗くなるところを、AI（LaMa）で描き足し直す。
画面では、中継点に近づいたらこの絵（中継点の層）に切り替え、そこからさらに奥へ歩ける。

inpaint.py のあとに動かす。出力：public/paintings/<id>-way.jpg・<id>-way-depth.png、paintings.json の walk（歩ける距離と中継点）
"""

from __future__ import annotations

import json
import sys
import math
import time
from pathlib import Path

import numpy as np
import onnxruntime as ort
from PIL import Image, ImageFilter

import inpaint as ip

OUT = ip.OUT

# 画面と同じ数（src/viewer.ts）
PAINT_FOV = math.radians(50)
NEAR = 1.0
STRENGTH = 0.5
FAR = NEAR * (2 + 28 * STRENGTH**1.5)
CUT = 1.12
EDGE = 1.25
EDGE_R = 3
BACK_SCALE = 1.03
DEEP_SCALE = 1.06

WIDE = 1.3  # 中継点の絵は、元の絵より少し広く（見回しても端が見えないように）
OUT_LONG = 1400  # 中継点の絵の長い辺
STRETCH = 2.0  # 中継点から見て、元の画素がこれより大きく引き伸ばされるところは描き足し直す


def distance(d: np.ndarray) -> np.ndarray:
    """視差（0〜1、近いほど大きい）→ 距離（画面と同じ）"""
    return 1 / (d * (1 / NEAR - 1 / FAR) + 1 / FAR)


def walk_max(dist: np.ndarray) -> float:
    """歩ける距離（画面と同じ決まり）：真ん中あたりの距離の 85% と、遠いほうから2割くらいのところの 42% の大きい方"""
    s = np.sort(dist.ravel())
    return float(max(np.median(s) * 0.85, s[int(len(s) * 0.8)] * 0.42))


def paint_tan(aspect: float) -> tuple[float, float]:
    t = math.tan(PAINT_FOV / 2)
    return (t, t / aspect) if aspect >= 1 else (t * aspect, t)


def load_depth(path: Path) -> np.ndarray:
    return np.asarray(Image.open(path).convert("L"), dtype=np.float32) / 255


def up(a: np.ndarray, size: tuple[int, int], nearest: bool = False) -> np.ndarray:
    return np.asarray(Image.fromarray(a.astype(np.float32), mode="F").resize(size, Image.NEAREST if nearest else Image.BILINEAR))


def edge_mask(disp: np.ndarray) -> np.ndarray:
    """奥行きの境目（画面で切る三角形のあたり）"""
    dist = distance(disp)
    far = distance(ip.shift_min(ip.shift_min(disp, EDGE_R, 1), EDGE_R, 0))
    near = distance(-ip.shift_min(ip.shift_min(-disp, EDGE_R, 1), EDGE_R, 0))
    e = far / near > EDGE
    # となりとの比（画面の三角形ごとの比べ方に近いもの）
    r = np.ones_like(dist)
    r[:, 1:] = np.maximum(r[:, 1:], np.maximum(dist[:, 1:] / dist[:, :-1], dist[:, :-1] / dist[:, 1:]))
    r[1:, :] = np.maximum(r[1:, :], np.maximum(dist[1:, :] / dist[:-1, :], dist[:-1, :] / dist[1:, :]))
    return e | (r > CUT)


def points(img: Image.Image, disp: np.ndarray, scale: float, tx: float, ty: float, u0=0.0, v0=0.0, su=1.0, sv=1.0, drop: np.ndarray | None = None):
    """層の画素を3Dの点に。(u, v) は元の絵の位置（u0・su で、絵の外まで広い層にも合わせる）。v は上向き（画面と同じ）"""
    W, H = img.size
    d = distance(up(disp, (W, H))) * scale
    ys, xs = np.mgrid[0:H, 0:W]
    u = u0 + su * (xs + 0.5) / W
    v = v0 + sv * (1 - (ys + 0.5) / H)
    X = (u * 2 - 1) * tx * d
    Y = (v * 2 - 1) * ty * d
    Z = -d
    col = np.asarray(img.convert("RGB"), dtype=np.float32)
    # 元の画素の大きさ（3D空間での幅）。引き伸ばされ方を見るため
    size = 2 * tx * su * d / W
    keep = np.ones((H, W), dtype=bool) if drop is None else ~up(drop.astype(np.float32), (W, H), nearest=True).astype(bool)
    return X[keep], Y[keep], Z[keep], col[keep], size[keep]


def render(layers, zw: float, kx: float, ky: float, Wo: int, Ho: int):
    """点を、中継点（0, 0, -zw）から見た絵に描く。近い点が勝つ。引き伸ばされる点は、まわりの数画素にも描く"""
    img = np.zeros((Ho, Wo, 3), dtype=np.float32)
    zbuf = np.full((Ho, Wo), np.inf, dtype=np.float32)
    stretch = np.zeros((Ho, Wo), dtype=np.float32)
    allx, ally, allz, allc, alls = [], [], [], [], []
    for X, Y, Z, C, S in layers:
        dz = -(Z + zw)  # 中継点から前への距離
        ok = dz > 0.05
        px = (X[ok] / (kx * dz[ok]) + 1) / 2 * Wo
        py = (1 - (Y[ok] / (ky * dz[ok]) + 1) / 2) * Ho
        # 1つの点が、中継点の絵で何画素ぶんになるか
        s = S[ok] / (2 * kx * dz[ok] / Wo)
        allx.append(px)
        ally.append(py)
        allz.append(dz[ok])
        allc.append(C[ok])
        alls.append(s)
    px, py, dz, col, s = (np.concatenate(a) for a in (allx, ally, allz, allc, alls))
    for r in (0, 1, 2):
        sel = (s <= 1.5) if r == 0 else ((s > 1 + 2 * (r - 1) + 0.5) & (s <= 1 + 2 * r + 0.5)) if r < 2 else (s > 3.5) & (s <= 6)
        for oy in range(-r, r + 1):
            for ox in range(-r, r + 1):
                ix = np.floor(px[sel]).astype(int) + ox
                iy = np.floor(py[sel]).astype(int) + oy
                ok = (ix >= 0) & (ix < Wo) & (iy >= 0) & (iy < Ho)
                ix, iy, z, c, ss = ix[ok], iy[ok], dz[sel][ok], col[sel][ok], s[sel][ok]
                if len(ix) == 0:
                    continue
                lin = iy * Wo + ix
                order = np.lexsort((z, lin))  # 画素ごとに、近い順
                lin, z, c, ss = lin[order], z[order], c[order], ss[order]
                first = np.r_[True, lin[1:] != lin[:-1]]
                lin, z, c, ss = lin[first], z[first], c[first], ss[first]
                zb = zbuf.ravel()
                win = z < zb[lin]
                zb[lin[win]] = z[win]
                img.reshape(-1, 3)[lin[win]] = c[win]
                stretch.ravel()[lin[win]] = ss[win]
    return img, zbuf, stretch


def main() -> None:
    sess = ort.InferenceSession(str(ip.DATA / "lama.onnx"))
    names = [i.name for i in sess.get_inputs()]
    paintings = json.loads((OUT / "paintings.json").read_text())
    only = sys.argv[1:]  # 作品の id を渡すと、その作品だけ作り直す
    for p in paintings:
        if only and p["id"] not in only:
            continue
        t0 = time.time()
        pid = p["id"]
        aspect = p["width"] / p["height"]
        tx, ty = paint_tan(aspect)
        disp = load_depth(OUT / f"{pid}-depth.png")
        zw = walk_max(distance(disp))
        layers = [
            points(Image.open(OUT / f"{pid}.jpg"), disp, 1.0, tx, ty, drop=edge_mask(disp)),
            points(Image.open(OUT / f"{pid}-back.jpg"), load_depth(OUT / f"{pid}-back-depth.png"), BACK_SCALE, tx, ty),
        ]
        px, py = p["deep"]["padX"], p["deep"]["padY"]
        layers.append(points(Image.open(OUT / f"{pid}-deep.jpg"), load_depth(OUT / f"{pid}-deep-depth.png"), DEEP_SCALE, tx, ty, -px, -py, 1 + 2 * px, 1 + 2 * py))
        kx, ky = tx * WIDE, ty * WIDE
        Wo, Ho = (OUT_LONG, round(OUT_LONG / aspect)) if aspect >= 1 else (round(OUT_LONG * aspect), OUT_LONG)
        img, zbuf, stretch = render(layers, zw, kx, ky, Wo, Ho)
        hole = ~np.isfinite(zbuf)
        rough = stretch > STRETCH
        mask = ip.box((hole | rough).astype(np.float32), 2) > 0.01
        # 奥行き：穴は、まわりからなめらかに（視差＝距離の逆数でつなぐ）
        inv = np.where(hole, 0, 1 / np.where(hole, 1, zbuf))
        inv = np.where(hole, ip.box(ip.push_pull(inv, ~hole), 4), inv)
        dist = 1 / np.maximum(inv, 1e-4)
        photo = Image.fromarray(np.clip(img, 0, 255).astype(np.uint8))
        filled = ip.lama(sess, names, photo, mask)
        filled.save(OUT / f"{pid}-way.jpg", quality=82, optimize=True)
        # 奥行きは 16bit を2つの色に分けて保存（R：上の8bit、G：下の8bit）。画面で距離に戻す
        dmin, dmax = float(dist.min()), float(dist.max())
        q = (1 / dist - 1 / dmax) / (1 / dmin - 1 / dmax)
        q16 = np.clip(np.round(q * 65535), 0, 65535).astype(np.uint16)
        small = (round(Wo * 512 / max(Wo, Ho)), round(Ho * 512 / max(Wo, Ho)))
        q16 = np.asarray(Image.fromarray(q16.astype(np.int32), mode="I").resize(small, Image.NEAREST)).astype(np.uint16)
        rgb = np.stack([q16 >> 8, q16 & 255, np.zeros_like(q16)], -1).astype(np.uint8)
        Image.fromarray(rgb).save(OUT / f"{pid}-way-depth.png", optimize=True)
        walk2 = walk_max(dist)
        p["walk"] = {"first": round(zw, 4), "way": {"z": round(zw, 4), "kx": round(kx, 5), "ky": round(ky, 5), "dmin": round(dmin, 5), "dmax": round(dmax, 5)}, "second": round(walk2, 4)}
        print(f"{p['ja']}：中継点 {zw:.2f}、その先 {walk2:.2f}。描き足すところ {mask.mean() * 100:.0f}%（穴 {hole.mean() * 100:.0f}%）（{time.time() - t0:.1f}秒）", flush=True)
    (OUT / "paintings.json").write_text(json.dumps(paintings, ensure_ascii=False, indent=1))


if __name__ == "__main__":
    main()
