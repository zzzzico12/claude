"""評価：遠近法がはっきりした絵で、推定した奥行きが消失点に向かってなめらかに深くなっているか（uv run python scripts/eval.py）

- 奥行き：scripts/prepare.py が保存した Depth Anything V2 Small の出力（data/<作品>-depth.npy。近いほど大きい）
- 線：絵を見て、手前から消失点（または奥の端）へ向かう線を手で決めた（人や物をなるべく避けて、地面・床・橋の上を通す）
- 線の上に 60点とり、次の3つを数える
  1. 順位相関（スピアマン）：手前からの進み具合と「遠さ」（1 − 奥行き）の相関。1 なら、進むほどきっちり遠くなる
  2. なめらかさ：となりの点へ進んだとき、遠くなる（または変わらない）割合（0.01 までの戻りは許す）
  3. いちばん大きな戻り（手前に戻った量）
- 比べるもの：「絵の下ほど近い」という単純な決まり。上から消失点へ下りる線（建物の軒・壁の上の縁）では、この決まりは逆になる
"""

from __future__ import annotations

import json
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"

# 線：[(始点 x, y), (終点 x, y)]（絵の幅・高さに対する割合。始点が手前）
# ground：下から上へ（地面・床）。「絵の下ほど近い」という単純な決まりでも当たる
# upper：上から消失点へ下りていく（建物の軒・壁の上の縁）。単純な決まりでは逆になるので、遠近を読めているかの確かめになる
LINES = {
    "caillebotte-paris-street": {
        "ground": ("石畳の上を、左の奥の消失点（人の目の高さ、左寄り）へ", [[(0.04, 0.97), (0.19, 0.45)], [(0.14, 0.97), (0.21, 0.45)], [(0.24, 0.97), (0.23, 0.45)]]),
        "upper": ("左の建物の軒・窓の並びを、上の端から消失点へ", [[(0.02, 0.06), (0.17, 0.4)], [(0.02, 0.22), (0.17, 0.42)]]),
    },
    "van-gogh-bedroom": {
        "ground": ("床の上を、奥の壁の下（中央）へ", [[(0.22, 0.97), (0.42, 0.52)], [(0.42, 0.97), (0.46, 0.52)], [(0.58, 0.97), (0.5, 0.55)]]),
        "upper": ("左右の壁の上の縁を、上の角から奥へ", [[(0.03, 0.03), (0.2, 0.25)], [(0.98, 0.03), (0.86, 0.2)]]),
    },
    "bruegel-harvesters": {
        "ground": ("左の麦畑から、地平線（遠くの海）へ", [[(0.08, 0.95), (0.1, 0.34)], [(0.17, 0.95), (0.19, 0.34)]]),
    },
    "hiroshige-sudden-shower": {
        # はじめは右上を手前と読んで逆向きに引いていた。橋は左下へ手前に出てくる（左下の橋脚が太い）
        # 座標は紙の余白を切ったあと（切る前は (0.12, 0.84)→(0.93, 0.6)）
        "ground": ("大はしの上を、手前（左下）から向こう（右上）へ", [[(0.03, 0.89), (0.98, 0.61)]]),
    },
}
N = 60


def sample(d: np.ndarray, a, b) -> np.ndarray:
    h, w = d.shape
    t = np.linspace(0, 1, N)
    xs = np.clip(((a[0] + (b[0] - a[0]) * t) * (w - 1)).round().astype(int), 0, w - 1)
    ys = np.clip(((a[1] + (b[1] - a[1]) * t) * (h - 1)).round().astype(int), 0, h - 1)
    return d[ys, xs]


def spearman(x: np.ndarray, y: np.ndarray) -> float:
    rx = np.argsort(np.argsort(x)).astype(float)
    ry = np.argsort(np.argsort(y)).astype(float)
    return float(np.corrcoef(rx, ry)[0, 1])


def y_prior(shape) -> np.ndarray:
    """比べる：「絵の下ほど近い」という単純な決まり（近いほど大きい値）"""
    h, w = shape
    return np.repeat(np.linspace(0, 1, h)[:, None], w, axis=1)


def measure(d: np.ndarray, lines) -> dict:
    rhos, smooth, back = [], [], []
    for a, b in lines:
        far = 1 - sample(d, a, b)  # 遠さ
        rhos.append(spearman(np.arange(N), far))
        steps = np.diff(far)
        smooth.append(float(np.mean(steps >= -0.01)))
        back.append(float(max(0.0, -steps.min())))
    return {"rho": float(np.mean(rhos)), "smooth": float(np.mean(smooth)), "maxBack": float(max(back))}


def main() -> None:
    paintings = {p["id"]: p for p in json.loads((ROOT / "public/paintings/paintings.json").read_text())}
    L = ["# Day 13 の評価結果", "", "遠近法がはっきりした絵で、手前から消失点（奥の端）へ向かう線の上の奥行きを調べた。奥行きは Depth Anything V2 Small（近いほど大きい値）。", ""]
    L += ["| 作品 | 線 | 順位相関（1 が理想） | なめらかさ（遠くなる割合） | いちばん大きな戻り | 比べる：「下ほど近い」の相関 |", "| --- | --- | --- | --- | --- | --- |"]
    for pid, cfg in LINES.items():
        d = np.load(DATA / f"{pid}-depth.npy")
        for kind in ("ground", "upper"):
            if kind not in cfg:
                continue
            note, lines = cfg[kind]
            m = measure(d, lines)
            base = measure(y_prior(d.shape), lines)
            L.append(f"| {paintings[pid]['ja']} | {'下から' if kind == 'ground' else '上から'}：{note}（{len(lines)}本） | {m['rho']:.2f} | {m['smooth'] * 100:.0f}% | {m['maxBack']:.2f} | {base['rho']:.2f} |")
    L += ["", f"- 線の上に {N}点。なめらかさは、となりの点へ進んだとき遠くなる（または 0.01 までの戻り）割合", "- 「下ほど近い」：絵の下の方ほど近いとするだけの決まり。下から上への線では当たるが、上から消失点へ下りる線では逆（−1）になる。上からの線でも 1 に近ければ、モデルは遠近を読めている", ""]
    MARK = "<!-- ここから下は手で書いた部分（pnpm eval で作り直しても残る） -->"
    p = ROOT / "eval" / "RESULTS.md"
    prev = p.read_text() if p.exists() else ""
    hand = prev[prev.index(MARK) :] if MARK in prev else f"{MARK}\n\n## 気づいたこと\n\n（結果を見て書く）\n"
    p.write_text("\n".join(L) + "\n" + hand)
    print("\n".join(L))


if __name__ == "__main__":
    main()
