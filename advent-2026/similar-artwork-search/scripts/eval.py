"""評価（pnpm eval）：上位10件に、同じ作家・同じ芸術運動（Wikidata）の作品がどれだけ入るか

- 全部の絵について、似ている順に10件（自分は除く）を出し、同じ作家（P170）・同じ芸術運動（作品か作家の P135）の作品の数を数える
- くらべる相手：ランダムに10件選んだときの数（その絵と同じ作家・運動の作品が全体に何点あるかから、期待値を計算）
- モデルごと：CLIP・DINOv2・2つの平均
- 横断：上位10件のうち、ほかの美術館の作品の割合（モデルが「美術館ごとの撮り方」を似ていると見てしまわないか）
出力：eval/RESULTS.md（手で書いた部分は残す）
"""

from __future__ import annotations

import json
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
K = 10
MARK = "<!-- ここから下は手で書いた部分（pnpm eval で作り直しても残る） -->"


def main() -> None:
    cat = json.loads((ROOT / "public" / "data" / "works.json").read_text())
    works = cat["works"]
    n = len(works)
    vecs = {m: np.load(DATA / f"{m}.npy") for m in ("clip", "dino")}
    sims = {m: v @ v.T for m, v in vecs.items()}
    sims["both"] = (sims["clip"] + sims["dino"]) / 2
    names = {"clip": "CLIP（何が描いてあるか）", "dino": "DINOv2（形・構図・質感）", "both": "2つの平均"}

    creators = [set(w["creators"]) for w in works]
    moves = [set(w["movements"]) for w in works]
    museum = np.array([w["museum"] for w in works])
    # 同じ作家・同じ運動の行列（ランダムの期待値と、上位10件の数え上げに使う）
    same_a = np.array([[bool(creators[i] & creators[j]) for j in range(n)] for i in range(n)])
    same_m = np.array([[bool(moves[i] & moves[j]) for j in range(n)] for i in range(n)])
    np.fill_diagonal(same_a, False)
    np.fill_diagonal(same_m, False)
    has_peer_a = same_a.any(1)  # 同じ作家の作品がほかにもある絵だけを数える
    has_m = np.array([bool(m) for m in moves])
    has_peer_m = has_m & same_m.any(1)

    rows = []
    examples = {}
    for key, S in sims.items():
        S = S.copy()
        np.fill_diagonal(S, -np.inf)
        top = np.argsort(-S, axis=1)[:, :K]
        a = same_a[np.arange(n)[:, None], top].sum(1)
        m = same_m[np.arange(n)[:, None], top].sum(1)
        other = (museum[top] != museum[:, None]).mean(1)
        rows.append(
            {
                "model": names[key],
                "artist": float(a[has_peer_a].mean()),
                "artistHit": float((a[has_peer_a] > 0).mean()),
                "movement": float(m[has_peer_m].mean()),
                "movementHit": float((m[has_peer_m] > 0).mean()),
                "otherMuseum": float(other.mean()),
            }
        )
        examples[key] = top
    rand_a = (same_a.sum(1) / (n - 1) * K)[has_peer_a].mean()
    rand_m = (same_m.sum(1) / (n - 1) * K)[has_peer_m].mean()
    rand_other = np.mean([(museum != museum[i]).sum() / (n - 1) for i in range(n)])

    by_museum = {k: int((museum == k).sum()) for k in cat["museums"]}
    L = [
        "# Day 14 の評価結果",
        "",
        f"- 作品：{n:,}点（" + "・".join(f"{cat['museums'][k]['ja']} {v:,}" for k, v in by_museum.items()) + f"）。{cat['collectedAt']} に取得",
        f"- 同じ作家：ほかに同じ作家の作品がある絵 {int(has_peer_a.sum()):,}点について数えた。同じ芸術運動：芸術運動（Wikidata の P135）が分かり、ほかにも同じ運動の作品がある絵 {int(has_peer_m.sum()):,}点について数えた",
        "- 上位10件は自分を除く。ランダムは、10件をでたらめに選んだときの期待値",
        "",
        "| モデル | 同じ作家（10件中の平均） | 同じ作家が1件以上 | 同じ芸術運動（10件中の平均） | 同じ芸術運動が1件以上 | ほかの美術館の作品の割合 |",
        "| --- | --- | --- | --- | --- | --- |",
    ]
    for r in rows:
        L.append(f"| {r['model']} | {r['artist']:.2f} 件 | {r['artistHit'] * 100:.0f}% | {r['movement']:.2f} 件 | {r['movementHit'] * 100:.0f}% | {r['otherMuseum'] * 100:.0f}% |")
    L.append(f"| ランダム（くらべる相手） | {rand_a:.2f} 件 | — | {rand_m:.2f} 件 | — | {rand_other * 100:.0f}% |")
    L += ["", f"- ランダムとの比：CLIP は同じ作家 {rows[0]['artist'] / rand_a:.0f} 倍・同じ芸術運動 {rows[0]['movement'] / rand_m:.1f} 倍、DINOv2 は同じ作家 {rows[1]['artist'] / rand_a:.0f} 倍・同じ芸術運動 {rows[1]['movement'] / rand_m:.1f} 倍", ""]

    # 作家ごと：作品の多い作家で、CLIP と DINOv2 のどちらが同じ作家を多く拾うか
    from collections import Counter

    cnt = Counter(c for w in works for c in w["creators"])
    top_creators = [c for c, k in cnt.most_common(12) if k >= 8]
    if top_creators:
        L += ["## 作品の多い作家：上位10件に入った同じ作家の作品（平均）", "", "| 作家 | 作品の数 | CLIP | DINOv2 |", "| --- | --- | --- | --- |"]
        for c in top_creators:
            idx = [i for i in range(n) if c in creators[i]]
            vals = []
            for key in ("clip", "dino"):
                top = examples[key][idx]
                vals.append(np.mean([sum(c in creators[j] for j in row) for row in top]))
            name = cat["creators"].get(c, {})
            L.append(f"| {name.get('ja') or name.get('en') or c} | {len(idx)} | {vals[0]:.1f} | {vals[1]:.1f} |")
        L.append("")

    out = ROOT / "eval" / "RESULTS.md"
    prev = out.read_text() if out.exists() else ""
    hand = prev[prev.index(MARK) :] if MARK in prev else f"{MARK}\n\n## 気づいたこと\n\n（結果を見て書く）\n"
    out.write_text("\n".join(L) + "\n" + hand)
    print("\n".join(L))


if __name__ == "__main__":
    main()
