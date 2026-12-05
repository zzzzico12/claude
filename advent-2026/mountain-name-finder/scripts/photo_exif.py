"""評価用の写真の、元の写真の情報（EXIF）から焦点距離（35mm 判に直したもの）を取る（pnpm eval-photos のあと）

Commons の縮小画像には写真の情報が残っていないので、API（imageinfo の metadata）で元の写真の情報を読む。
35mm 判に直した焦点距離（FocalLengthIn35mmFilm）があれば、それで横の画角が決まる（スマホの写真ならたいていある）。
元の写真の縦横と、縮小画像の縦横が違う（切り抜いてある）ものは使わない
→ data/photos.json の各写真に f35 を足す
"""

from __future__ import annotations

import json
import time
from pathlib import Path

from collect_photos import DATA, get


def main() -> None:
    p = DATA / "photos.json"
    photos = json.loads(p.read_text())
    n = 0
    for ph in photos:
        if "f35" in ph:
            continue
        ii = get({"action": "query", "titles": ph["title"], "prop": "imageinfo", "iiprop": "metadata|size"})["query"]["pages"][0]["imageinfo"][0]
        meta = {m["name"]: m["value"] for m in (ii.get("metadata") or []) if isinstance(m, dict) and "name" in m}
        f35 = meta.get("FocalLengthIn35mmFilm")
        try:
            f35 = float(f35) if f35 else None
        except (TypeError, ValueError):
            f35 = None
        # 切り抜きの見分け：縮小画像と元の写真の縦横の比
        if f35 and ph.get("width") and ph.get("height") and abs(ii["width"] / ii["height"] - ph["width"] / ph["height"]) > 0.02:
            f35 = None
        # 元の写真の縦横（横長か）：EXIF の向きで縦になっているものは、縮小画像の縦横で判断する
        ph["f35"] = f35
        n += f35 is not None
        time.sleep(0.5)
    p.write_text(json.dumps(photos, ensure_ascii=False, indent=1))
    print(f"焦点距離が分かった写真：{n} / {len(photos)}")


if __name__ == "__main__":
    main()
