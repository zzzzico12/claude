"""見どころのある決勝を OpenF1 から取り、全車の位置・順位・タイム差・ピット・レースコントロール・天気を
public/data/<レース>.json に書き出す

- OpenF1（https://openf1.org、CC BY-NC-SA 4.0、非公式・非商用）
- 生データは data/raw/<レース>/ にキャッシュする（Git 管理外）。リクエストは 2 秒おき
- 時刻はスタート（1 周目の始まり）を 0 秒にした秒数
- 位置は 0.5 秒ごとに補間し、m 単位の整数を差分で詰める（null の次は絶対値に戻る）。5 秒以上データがないところは null

使い方：uv run python scripts/fetch.py [レースのキー ...]
"""

import bisect
import json
import math
import sys
import time
import urllib.error
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
RAW = ROOT / "data" / "raw"
OUT = ROOT / "public" / "data"
UA = "advent-2026/f1-ai-commentary (https://github.com/zzzzico12/claude)"
STEP = 0.5  # 位置の格子（秒）
CHUNK = 20 * 60  # location を取る区切り（秒）

RACES = {
    "2024-brazil": {"key": 9636, "title": "2024 サンパウロGP 決勝", "note": "雨と赤旗。フェルスタッペンが17番グリッドから優勝"},
    "2024-canada": {"key": 9531, "title": "2024 カナダGP 決勝", "note": "雨のモントリオール。セーフティカーが2回"},
    "2025-britain": {"key": 9947, "title": "2025 イギリスGP 決勝", "note": "雨のシルバーストン。セーフティカーが4回"},
    "2026-abudhabi": {"key": 11436, "title": "2026 アブダビGP 決勝", "note": "2026年の最終戦"},
}

_last = 0.0


def get(url: str, cache: Path):
    global _last
    if cache.exists():
        return json.loads(cache.read_text())
    for attempt in range(5):
        wait = 2.0 - (time.time() - _last)
        if wait > 0:
            time.sleep(wait)
        _last = time.time()
        try:
            req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "application/json"})
            with urllib.request.urlopen(req, timeout=90) as r:
                data = json.loads(r.read().decode("utf-8"))
            cache.parent.mkdir(parents=True, exist_ok=True)
            cache.write_text(json.dumps(data))
            return data
        except urllib.error.HTTPError as e:
            if e.code == 404:  # OpenF1 は「該当なし」を 404 で返す
                cache.parent.mkdir(parents=True, exist_ok=True)
                cache.write_text("[]")
                return []
            print(f"  retry {attempt + 1}: {e}", file=sys.stderr)
            time.sleep(10 * (attempt + 1))
        except Exception as e:  # 429・一時的なエラーは待ってやり直す
            print(f"  retry {attempt + 1}: {e}", file=sys.stderr)
            time.sleep(10 * (attempt + 1))
    raise RuntimeError(f"取得できませんでした: {url}")


def openf1(path: str, cache: str, **params):
    q = "&".join(f"{k}{v}" if k.endswith((">", "<")) else f"{k}={v}" for k, v in params.items())
    return get(f"https://api.openf1.org/v1/{path}?{q}", RAW / cache)


def ts(s: str) -> float:
    return datetime.fromisoformat(s).timestamp()


def iso(t: float) -> str:
    return datetime.fromtimestamp(t, timezone.utc).strftime("%Y-%m-%dT%H:%M:%S")


def start_time(laps):
    """スタートの時刻：2 周目の始まり − 1 周目の周回タイム の最小（ポールの車がスタートを切った時刻に近い）"""
    by = {}
    for l in laps:
        by.setdefault(l["driver_number"], {})[l["lap_number"]] = l
    cands = []
    for ls in by.values():
        l1, l2 = ls.get(1), ls.get(2)
        if l1 and l2 and l1.get("lap_duration") and l2.get("date_start"):
            cands.append(ts(l2["date_start"]) - l1["lap_duration"])
    return min(cands)


def resample(pts, t0, n):
    """(時刻, x, y) の列を t0 から STEP 秒ごとの n 点に補間。5 秒以上あいたところは None"""
    ts_ = [p[0] for p in pts]
    xs, ys = [], []
    for i in range(n):
        t = t0 + i * STEP
        j = bisect.bisect_right(ts_, t)
        if j == 0 or j >= len(pts) or ts_[j] - ts_[j - 1] > 5:
            xs.append(None)
            ys.append(None)
            continue
        a, b = pts[j - 1], pts[j]
        u = (t - a[0]) / ((b[0] - a[0]) or 1e-9)
        xs.append(round(a[1] + (b[1] - a[1]) * u))
        ys.append(round(a[2] + (b[2] - a[2]) * u))
    return xs, ys


def delta(vals):
    """差分で詰める。None の次（と最初）は絶対値"""
    out, prev = [], None
    for v in vals:
        if v is None:
            out.append(None)
        elif prev is None:
            out.append(v)
        else:
            out.append(v - prev)
        prev = v
    return out


def track_line(pts, t_from, t_to):
    """コース図：1 周の軌跡を 2 m 以上の間隔に間引く"""
    line = [(x, y) for t, x, y in pts if t_from <= t <= t_to]
    thin = [line[0]]
    for p in line[1:]:
        if math.dist(p, thin[-1]) >= 2:
            thin.append(p)
    return [[round(x), round(y)] for x, y in thin]


def main():
    slugs = sys.argv[1:] or list(RACES)
    OUT.mkdir(parents=True, exist_ok=True)
    for slug in slugs:
        meta = RACES[slug]
        key = meta["key"]
        sess = openf1("sessions", f"{slug}/session.json", session_key=key)[0]
        print(f"{slug}: {sess['location']} {sess['date_start'][:10]}", flush=True)
        drivers = openf1("drivers", f"{slug}/drivers.json", session_key=key)
        laps = openf1("laps", f"{slug}/laps.json", session_key=key)
        pits = openf1("pit", f"{slug}/pit.json", session_key=key)
        position = openf1("position", f"{slug}/position.json", session_key=key)
        intervals = openf1("intervals", f"{slug}/intervals.json", session_key=key)
        rc = openf1("race_control", f"{slug}/race_control.json", session_key=key)
        weather = openf1("weather", f"{slug}/weather.json", session_key=key)
        result = openf1("session_result", f"{slug}/result.json", session_key=key)

        t0 = start_time(laps)
        lap_end = [ts(l["date_start"]) + l["lap_duration"] for l in laps if l.get("date_start") and l.get("lap_duration")]
        chequered = [ts(m["date"]) for m in rc if m.get("flag") == "CHEQUERED"]
        t_end = max(lap_end + chequered) + 60
        n = int((t_end - (t0 - 60)) / STEP) + 1
        print(f"  スタート {iso(t0)}・{(t_end - t0) / 60:.0f} 分", flush=True)

        cars = []
        line = None
        for d in sorted(drivers, key=lambda d: d["driver_number"]):
            num = d["driver_number"]
            pts = []
            a = t0 - 90
            while a < t_end:
                b = min(a + CHUNK, t_end)
                rows = openf1(
                    "location",
                    f"{slug}/loc-{num}-{int(a - t0)}.json",
                    session_key=key,
                    driver_number=num,
                    **{"date>": iso(a), "date<": iso(b)},
                )
                pts += [(ts(r["date"]), r["x"] / 10, r["y"] / 10) for r in rows if r.get("x") is not None and not (r["x"] == 0 and r["y"] == 0)]
                a = b
            pts.sort()
            print(f"  #{num} {d.get('name_acronym')} 位置 {len(pts)} 点", flush=True)
            if len(pts) < 100:
                continue
            xs, ys = resample(pts, t0 - 60, n)
            cars.append({"num": num, "x": delta(xs), "y": delta(ys)})
            # コース図：勝った人の 5 周目（スタートの混乱と雨のピットを避ける）
            if line is None and any(r["driver_number"] == num and r.get("position") == 1 for r in result):
                l5 = next((l for l in laps if l["driver_number"] == num and l["lap_number"] == 5 and l.get("date_start") and l.get("lap_duration")), None)
                if l5:
                    s = ts(l5["date_start"])
                    line = track_line(pts, s, s + l5["lap_duration"])

        rel = lambda s: round(ts(s) - t0, 2)  # noqa: E731
        res_by = {r["driver_number"]: r for r in result}
        data = {
            "id": slug,
            "title": meta["title"],
            "note": meta["note"],
            "circuit": sess["circuit_short_name"],
            "date": sess["date_start"][:10],
            "laps": max((r.get("number_of_laps") or 0) for r in result),
            "step": STEP,
            "frameStart": -60,
            "frames": n,
            "track": line,
            "drivers": [
                {
                    "num": d["driver_number"],
                    "code": d.get("name_acronym"),
                    "name": d.get("full_name") or d.get("broadcast_name"),
                    "team": d.get("team_name"),
                    "color": "#" + (d.get("team_colour") or "888888"),
                    "finish": res_by.get(d["driver_number"], {}).get("position"),
                    "status": (
                        "失格"
                        if res_by.get(d["driver_number"], {}).get("dsq")
                        else "出走せず"
                        if res_by.get(d["driver_number"], {}).get("dns")
                        else "リタイア"
                        if res_by.get(d["driver_number"], {}).get("dnf")
                        else "完走"
                    ),
                    "gapToLeader": res_by.get(d["driver_number"], {}).get("gap_to_leader"),
                }
                for d in sorted(drivers, key=lambda d: (res_by.get(d["driver_number"], {}).get("position") or 99))
            ],
            "cars": cars,
            # [時刻, 番号, 順位]
            "position": [[rel(p["date"]), p["driver_number"], p["position"]] for p in sorted(position, key=lambda p: p["date"])],
            # [時刻, 番号, 1 位との差, 前との差]（周回遅れは "+1 LAP" のような文字列）
            "intervals": [[rel(p["date"]), p["driver_number"], p.get("gap_to_leader"), p.get("interval")] for p in sorted(intervals, key=lambda p: p["date"])],
            # [番号, 周, 始まりの時刻, 周回タイム, ピットから出た周か]
            "lapsData": [
                [l["driver_number"], l["lap_number"], rel(l["date_start"]) if l.get("date_start") else None, l.get("lap_duration"), bool(l.get("is_pit_out_lap"))]
                for l in sorted(laps, key=lambda l: (l["driver_number"], l["lap_number"]))
            ],
            # [時刻, 番号, 周, ピットレーンにいた秒数]
            "pits": [[rel(p["date"]), p["driver_number"], p.get("lap_number"), p.get("pit_duration")] for p in sorted(pits, key=lambda p: p["date"])],
            # [時刻, 周, 種類, 旗, 対象の番号, 文]
            "raceControl": [
                [rel(m["date"]), m.get("lap_number"), m.get("category"), m.get("flag"), m.get("driver_number"), m.get("message")]
                for m in sorted(rc, key=lambda m: m["date"])
            ],
            # [時刻, 雨（0/1）, 気温, 路面温度]
            "weather": [[rel(w["date"]), w.get("rainfall"), w.get("air_temperature"), w.get("track_temperature")] for w in sorted(weather, key=lambda w: w["date"])],
            "source": {"openf1": f"https://api.openf1.org/v1/sessions?session_key={key}", "fetched": time.strftime("%Y-%m-%d")},
        }
        path = OUT / f"{slug}.json"
        path.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")))
        print(f"  → {path.name} {path.stat().st_size / 1e6:.1f} MB・{len(cars)} 台", flush=True)
    # 画面の選択肢：書き出したレース（RACES の順）
    index = [
        {k: d[k] for k in ("id", "title", "note", "date")}
        for d in (json.loads((OUT / f"{s}.json").read_text()) for s in RACES if (OUT / f"{s}.json").exists())
    ]
    (OUT / "index.json").write_text(json.dumps(index, ensure_ascii=False, indent=1))


if __name__ == "__main__":
    main()
