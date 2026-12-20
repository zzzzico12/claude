"""Day25 の評価：ルートが全地点に「現地の 22 時〜6 時」のうちに着いたかを検査し、回り方を比べる。

1. 夜の検査：route.json の順から到着時刻を計算し直し（route.json の時刻は使わない）、各地点のタイムゾーンで現地の時刻に直して、
   12/24 22:00〜12/25 6:00 に入っているかを全地点で確かめる。全地点にちょうど 1 回ずつ寄ったかも確かめる
2. 回り方を比べる：最適化（OR-Tools）・近い順（時間枠を見る）・東から西へ の総移動距離と、夜に着けた地点の数
3. ソリの速さを変えて、全地点に夜のうちに配れるいちばん遅い速さを、回り方ごとに探す（最適化は 1 回 45 秒）

使い方：uv run python scripts/eval.py [--sweep]   （結果は Markdown で表示。--sweep で 3 もやる）
"""

import json
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

sys.path.insert(0, str(Path(__file__).resolve().parent))
from solve import east_to_west, greedy, load, simulate, solve  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "public" / "data"


def night_check(order: list[int], stops: list[dict], dist, speed: float, year: int) -> dict:
    """到着時刻を計算し直し、現地の時刻で夜（22 時〜6 時）かを確かめる"""
    sim = simulate(order, stops, dist, speed)
    epoch = datetime(year, 12, 24, tzinfo=timezone.utc)
    ok, bad = 0, []
    for i, t in zip(order, sim["arrive"]):
        local = (epoch + timedelta(minutes=t)).astimezone(ZoneInfo(stops[i]["tz"]))
        lo = datetime(year, 12, 24, 22, tzinfo=local.tzinfo)
        hi = datetime(year, 12, 25, 6, tzinfo=local.tzinfo)
        # 秒の丸めの分だけ（1 秒）ゆるめる
        if lo - timedelta(seconds=1) <= local <= hi + timedelta(seconds=1):
            ok += 1
        else:
            bad.append((i, local.strftime("%m/%d %H:%M")))
    visited = len(order)
    once = len(set(order)) == len(order)
    return {"ok": ok, "bad": bad, "visited": visited, "once": once, "km": sim["km"], "hours": (sim["back"] - sim["depart"]) / 60, "wait": sim["waitMin"]}


def main() -> None:
    d, stops, dist = load()
    year = d["meta"]["year"]
    r = json.loads((DATA / "route.json").read_text())
    v = r["speed"]
    n = len(stops)
    print(f"## 夜のうちに着けたか（ソリは時速 {v:,.0f} km・地点 {n:,}）\n")
    print("| 回り方 | 寄った地点 | 1 回ずつ | 現地の 22 時〜6 時に着いた | 総移動距離 | 北極を出てから戻るまで | 待った時間の合計 |")
    print("| --- | --- | --- | --- | --- | --- | --- |")
    names = {"optimized": "最適化（OR-Tools）", "greedy": "近い順（時間枠を見る）", "eastToWest": "東から西へ"}
    res = {}
    for k in ("optimized", "greedy", "eastToWest"):
        c = night_check(r[k]["order"], stops, dist, v, year)
        res[k] = c
        print(f"| {names[k]} | {c['visited']:,}/{n:,} | {'はい' if c['once'] else 'いいえ'} | {c['ok']:,}/{n:,}（{c['ok'] / n * 100:.1f}%） | {c['km']:,.0f} km | {c['hours']:.1f} 時間 | {c['wait'] / 60:.1f} 時間 |")
    o, g, e = res["optimized"], res["greedy"], res["eastToWest"]
    print(f"\n総移動距離：最適化は 東から西へ の {o['km'] / e['km'] * 100:.1f}%、近い順 の {o['km'] / g['km'] * 100:.1f}%\n")
    for k, c in res.items():
        if c["bad"]:
            ex = "、".join(f"{stops[i]['name'] or stops[i]['country']}（現地 {t}）" for i, t in c["bad"][:5])
            print(f"- {names[k]} で夜に着けなかった例：{ex}")
    print("")

    if "--sweep" in sys.argv:
        print("## ソリの速さを変えたとき（全地点に夜のうちに配れたか）\n")
        print("| 時速 | 東から西へ | 近い順 | 最適化（OR-Tools 45 秒） |\n| --- | --- | --- | --- |")
        for sp in (10000, 15000, 20000, 25000, 30000, 35000, 40000, 60000):
            e2w = simulate(east_to_west(stops), stops, dist, sp)
            gr = simulate(greedy(stops, dist, sp), stops, dist, sp)
            op = solve(stops, dist, sp, 45, gr["order"])
            cell = lambda late, km: f"{n - late:,}/{n:,}・{km / 1e4:.0f}万 km"  # noqa: E731
            if op is None:
                oc = "答えなし"
            else:
                os_ = simulate(op["order"], stops, dist, sp) if op["order"] else None
                oc = cell(len(os_["late"]) + len(op["dropped"]), os_["km"]) if os_ else "答えなし"
            print(f"| {sp:,} km | {cell(len(e2w['late']), e2w['km'])} | {cell(len(gr['late']), gr['km'])} | {oc} |", flush=True)
        print("\n（「寄れた地点/全地点・総移動距離」。最適化は、夜のうちに回りきれない地点を落とすので、落とした地点も「配れなかった」に数える）")


if __name__ == "__main__":
    main()
