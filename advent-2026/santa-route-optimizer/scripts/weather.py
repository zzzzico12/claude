"""Day25 の天気：各地点の 12/24〜25（UTC）の 1 時間ごとの予報を、Open-Meteo から取る。

- 取るもの：天気の種類（WMO の天気コード）・気温・降雪量・降水量・雲の量
- 100 地点ずつ、2 秒おきに取る（Open-Meteo の無料版は非商用。CC BY 4.0）
- 今年のクリスマスの予報なので、公開の直前に取り直すとよい（予報は日ごとに変わる）

使い方：uv run python scripts/weather.py   → public/data/weather.json
"""

import json
import time
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "public" / "data"
UA = "advent-2026/santa-route-optimizer (https://github.com/zzzzico12/claude)"
BATCH = 100
VARS = ["weather_code", "temperature_2m", "snowfall", "precipitation", "cloud_cover"]


def fetch(lat: list[float], lon: list[float], year: int) -> list[dict]:
    q = urllib.parse.urlencode(
        {
            "latitude": ",".join(f"{x:.3f}" for x in lat),
            "longitude": ",".join(f"{x:.3f}" for x in lon),
            "hourly": ",".join(VARS),
            "start_date": f"{year}-12-24",
            "end_date": f"{year}-12-25",
            "timezone": "UTC",
        }
    )
    req = urllib.request.Request(f"https://api.open-meteo.com/v1/forecast?{q}", headers={"User-Agent": UA})
    for attempt in range(4):
        try:
            with urllib.request.urlopen(req, timeout=120) as r:
                d = json.loads(r.read())
            return d if isinstance(d, list) else [d]
        except Exception as e:  # 一時的な失敗は少し待って取り直す
            print(f"  取り直し {attempt + 1}：{e}", flush=True)
            time.sleep(10 * (attempt + 1))
    raise SystemExit("天気を取れなかった")


def main() -> None:
    d = json.loads((DATA / "stops.json").read_text())
    stops, year = d["stops"], d["meta"]["year"]
    out = []
    for b in range(0, len(stops), BATCH):
        ss = stops[b : b + BATCH]
        res = fetch([s["lat"] for s in ss], [s["lon"] for s in ss], year)
        for r in res:
            h = r["hourly"]
            out.append(
                {
                    # 12/24 0:00 UTC から 1 時間ごと（48 個）
                    "code": h["weather_code"],
                    "temp": [None if v is None else round(v) for v in h["temperature_2m"]],
                    "snow": [None if v is None else round(v, 1) for v in h["snowfall"]],
                    "precip": [None if v is None else round(v, 1) for v in h["precipitation"]],
                    "cloud": h["cloud_cover"],
                }
            )
        print(f"  天気 {min(b + BATCH, len(stops))}/{len(stops)}", flush=True)
        time.sleep(2)
    meta = {"source": "Open-Meteo（予報）", "fetched": datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC"), "hours": 48}
    (DATA / "weather.json").write_text(json.dumps({"meta": meta, "stops": out}, separators=(",", ":")))
    print(f"→ public/data/weather.json（{len(out)} 地点）", flush=True)


if __name__ == "__main__":
    main()
