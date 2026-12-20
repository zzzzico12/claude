"""Day25 の経路：北極を出て、全地点に「現地の 22 時〜6 時」のうちに寄り、北極に戻るルートを解く。

- 時間枠つき巡回セールスマン問題（1 台）。OR-Tools のルーティングで、総移動距離を最小にする
- 早く着いたら、時間枠が開くまで待ってよい（待ち時間は数えない）
- 移動の時間 = 大圏距離 ÷ ソリの速さ
- 比べる方法 1：東から西へ順に回る（タイムゾーンの東から。同じタイムゾーンは経度の東から）
- 比べる方法 2：いちばん早く配れる地点へ行く（現地の 22 時まで待つ時間も入れる）（OR-Tools の最初の答えのヒントにもする）

使い方：uv run python scripts/solve.py [--speed 時速km] [--seconds 探す秒数]
        → public/data/route.json（最適化した順と到着時刻・比べる方法の結果）
"""

import argparse
import json
import math
import time
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "public" / "data"
R_EARTH = 6371.0
POLE = (90.0, 0.0)


def gc_km(lat: np.ndarray, lon: np.ndarray) -> np.ndarray:
    """全部の組の大圏距離（km）"""
    la, lo = np.radians(lat), np.radians(lon)
    c = np.sin(la)[:, None] * np.sin(la)[None, :] + np.cos(la)[:, None] * np.cos(la)[None, :] * np.cos(lo[:, None] - lo[None, :])
    return R_EARTH * np.arccos(np.clip(c, -1, 1))


def load():
    d = json.loads((DATA / "stops.json").read_text())
    stops = d["stops"]
    lat = np.array([POLE[0]] + [s["lat"] for s in stops])
    lon = np.array([POLE[1]] + [s["lon"] for s in stops])
    return d, stops, gc_km(lat, lon)


def simulate(order: list[int], stops: list[dict], dist: np.ndarray, speed: float) -> dict:
    """順番に回ったときの到着時刻（分）・遅れ・距離。order は地点の添字（0 始まり）。北極を出る時刻は、最初の地点の枠が開くときに着くように決める"""
    kmpm = speed / 60
    first = order[0]
    t = stops[first]["open"] - dist[0, first + 1] / kmpm
    depart = t
    prev = 0
    total = 0.0
    arr, wait, late, early = [], 0.0, [], []
    for i in order:
        d = dist[prev, i + 1]
        total += d
        t += d / kmpm
        if t < stops[i]["open"]:
            wait += stops[i]["open"] - t
            t = stops[i]["open"]
        if t > stops[i]["close"]:
            late.append(i)
        arr.append(t)
        prev = i + 1
    total += dist[prev, 0]
    back = t + dist[prev, 0] / kmpm
    return {"order": order, "arrive": arr, "km": total, "late": late, "depart": depart, "back": back, "waitMin": wait}


def east_to_west(stops: list[dict]) -> list[int]:
    """比べる方法：タイムゾーンの東から（UTC との差の大きい順）。同じタイムゾーンは経度の東から"""
    return sorted(range(len(stops)), key=lambda i: (-stops[i]["utcOffset"], -stops[i]["lon"]))


def greedy(stops: list[dict], dist: np.ndarray, speed: float) -> list[int]:
    """次に寄る地点を、いちばん早く配れる順に選ぶ（OR-Tools の最初の答えのヒントにもする）
    - 今の場所と時刻から、まだ寄っていない地点に着く時刻（早ければ枠が開くまで待つ）を計算する
    - 枠が閉じるまで 60 分を切った地点があれば、その中でいちばん早く着ける所へ。なければ、いちばん早く着ける所へ
    - どこにも枠のうちに着けなければ、いちばん早く着ける所へ（遅れる）"""
    kmpm = speed / 60
    n = len(stops)
    op = np.array([s["open"] for s in stops], dtype=float)
    cl = np.array([s["close"] for s in stops], dtype=float)
    left = np.ones(n, dtype=bool)
    first = int(np.argmin(op))
    order, t, cur = [first], op[first], first + 1
    left[first] = False
    for _ in range(n - 1):
        arr = np.maximum(t + dist[cur, 1:] / kmpm, op)
        ok = left & (arr <= cl)
        urgent = ok & (cl - arr < 60)
        pool = urgent if urgent.any() else ok if ok.any() else left
        j = int(np.argmin(np.where(pool, arr, np.inf)))
        order.append(j)
        left[j] = False
        t, cur = arr[j], j + 1
    return order


def solve(stops: list[dict], dist: np.ndarray, speed: float, seconds: int, hint: list[int]) -> dict | None:
    from ortools.constraint_solver import pywrapcp, routing_enums_pb2

    n = len(stops) + 1
    km = np.rint(dist).astype(np.int64)
    # 時間は秒（短い移動が 0 分に丸まらないように）
    sec = np.rint(dist / (speed / 3600)).astype(np.int64)
    horizon = int(max(s["close"] for s in stops) * 60 + 6 * 3600)

    manager = pywrapcp.RoutingIndexManager(n, 1, 0)
    routing = pywrapcp.RoutingModel(manager)
    dcb = routing.RegisterTransitMatrix(km.tolist())
    routing.SetArcCostEvaluatorOfAllVehicles(dcb)
    tcb = routing.RegisterTransitMatrix(sec.tolist())
    routing.AddDimension(tcb, horizon, horizon, False, "time")
    tdim = routing.GetDimensionOrDie("time")
    for i, s in enumerate(stops):
        idx = manager.NodeToIndex(i + 1)
        tdim.CumulVar(idx).SetRange(int(s["open"] * 60), int(s["close"] * 60))
        # 夜のうちに着けない地点は落としてよいが、落とすと大きな罰（落ちた数を評価で数える）
        routing.AddDisjunction([idx], 10_000_000)

    params = pywrapcp.DefaultRoutingSearchParameters()
    params.first_solution_strategy = routing_enums_pb2.FirstSolutionStrategy.PARALLEL_CHEAPEST_INSERTION
    params.local_search_metaheuristic = routing_enums_pb2.LocalSearchMetaheuristic.GUIDED_LOCAL_SEARCH
    params.time_limit.seconds = seconds
    routing.CloseModelWithParameters(params)
    # 比べる方法の順を、最初の答えのヒントにする（時間枠を満たさない地点は、探しながら直る）
    init = routing.ReadAssignmentFromRoutes([[i + 1 for i in hint]], True)
    sol = routing.SolveFromAssignmentWithParameters(init, params) if init else routing.SolveWithParameters(params)
    if sol is None:
        return None
    order = []
    idx = routing.Start(0)
    while not routing.IsEnd(idx):
        node = manager.IndexToNode(idx)
        if node:
            order.append(node - 1)
        idx = sol.Value(routing.NextVar(idx))
    dropped = [i for i in range(len(stops)) if i not in set(order)]
    return {"order": order, "dropped": dropped}


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--speed", type=float, default=30000, help="ソリの速さ（時速 km）")
    ap.add_argument("--seconds", type=int, default=180, help="OR-Tools が探す秒数")
    a = ap.parse_args()
    d, stops, dist = load()
    t0 = time.time()
    base = simulate(east_to_west(stops), stops, dist, a.speed)
    print(f"東から西へ：{base['km']:.0f} km・夜に着けなかった地点 {len(base['late'])}/{len(stops)}", flush=True)
    gr = simulate(greedy(stops, dist, a.speed), stops, dist, a.speed)
    print(f"早く配れる順：{gr['km']:.0f} km・夜に着けなかった地点 {len(gr['late'])}", flush=True)
    res = solve(stops, dist, a.speed, a.seconds, gr["order"])
    if res is None:
        raise SystemExit("答えが見つからなかった")
    opt = simulate(res["order"], stops, dist, a.speed)
    print(f"最適化：{opt['km']:.0f} km・夜に着けなかった地点 {len(opt['late'])}・落とした地点 {len(res['dropped'])}（{time.time() - t0:.0f} 秒）", flush=True)

    def pack(r: dict) -> dict:
        return {
            "order": r["order"],
            "arrive": [round(x, 2) for x in r["arrive"]],
            "km": round(r["km"]),
            "late": r["late"],
            "depart": round(r["depart"], 2),
            "back": round(r["back"], 2),
            "waitMin": round(r["waitMin"]),
        }

    out = {
        "speed": a.speed,
        "seconds": a.seconds,
        "solver": "OR-Tools routing（PARALLEL_CHEAPEST_INSERTION → GUIDED_LOCAL_SEARCH）",
        "optimized": {**pack(opt), "dropped": res["dropped"]},
        "eastToWest": pack(base),
        "greedy": pack(gr),
    }
    (DATA / "route.json").write_text(json.dumps(out, separators=(",", ":")))
    print("→ public/data/route.json", flush=True)


if __name__ == "__main__":
    main()
