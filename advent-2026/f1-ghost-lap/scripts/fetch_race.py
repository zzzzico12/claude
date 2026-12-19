"""予選と同じグランプリの決勝を OpenF1 から取り、周ごとの通過時刻・周回タイム・順位・ピットを public/data/<予選>-race.json に書き出す

- OpenF1 の sessions（meeting_key で決勝を探す）・drivers・laps・pit・session_result・race_control
- 生データは data/raw/<予選>/race-*.json にキャッシュする（fetch.py と同じく 2 秒おき）

周の終わりの時刻（コントロールラインを通った時刻）：
- その周の始まり date_start + 公式の周回タイム lap_duration。どちらかがなければ、次の周の date_start
- 1 周目は date_start がないことが多いので、2 周目の date_start を使う
- 赤旗のあとなど、時刻が前の周より 40 秒以上進んでいないものは使わない（OpenF1 の記録が乱れていることがある）

2 人の差 = 同じ周を終えた時刻の差。順位 = その周を終えた順番（周回遅れは後ろになる）

使い方：uv run python scripts/fetch_race.py [予選のキー ...]（引数なしは、public/data に予選があるもの全部）
"""

import json
import sys
import time

from fetch import OUT, all_sessions, openf1, ts


def lap_ends(laps):
    """周の番号 → 周を終えた時刻（Unix 秒）"""
    by = {l["lap_number"]: l for l in laps}
    ends = {}
    prev = None
    for k in sorted(by):
        l = by[k]
        t = None
        if l.get("date_start") and l.get("lap_duration"):
            t = ts(l["date_start"]) + l["lap_duration"]
        elif by.get(k + 1, {}).get("date_start"):
            t = ts(by[k + 1]["date_start"])
        if t is None or (prev is not None and t < prev + 40):
            continue
        ends[k] = t
        prev = t
    return ends


def neutral_periods(rc):
    """セーフティカー（SC）・バーチャルセーフティカー（VSC）・赤旗の周の範囲"""
    out = []
    open_ = {}
    for m in sorted(rc, key=lambda m: m["date"]):
        msg = m.get("message") or ""
        lap = m.get("lap_number")
        if lap is None:
            continue
        if msg.startswith("VIRTUAL SAFETY CAR DEPLOYED"):
            open_["VSC"] = lap
        elif msg.startswith("VIRTUAL SAFETY CAR ENDING") and "VSC" in open_:
            out.append({"kind": "VSC", "from": open_.pop("VSC"), "to": lap})
        elif msg.startswith("SAFETY CAR DEPLOYED"):
            open_["SC"] = lap
        elif msg.startswith("SAFETY CAR IN THIS LAP") and "SC" in open_:
            out.append({"kind": "SC", "from": open_.pop("SC"), "to": lap})
        elif msg == "RED FLAG":
            out.append({"kind": "RED", "from": lap, "to": lap})
    return out


def main():
    sessions = all_sessions()
    slugs = sys.argv[1:] or [k for k in sessions if (OUT / f"{k}.json").exists()]
    failed = []
    for slug in slugs:
        try:
            build(slug, sessions[slug])
        except Exception as e:  # 決勝のデータが欠けているレースは飛ばす
            print(f"  失敗：{e}", file=sys.stderr)
            failed.append(slug)
    print(f"決勝 {len(slugs) - len(failed)} レースを書き出した" + (f"（失敗：{', '.join(failed)}）" if failed else ""))


def build(slug, meta):
        q = openf1("sessions", f"{slug}/session.json", session_key=meta["key"])[0]
        races = openf1("sessions", f"{slug}/race-session.json", meeting_key=q["meeting_key"], session_name="Race")
        if not races:
            raise RuntimeError("決勝のセッションがない")
        race = races[0]
        key = race["session_key"]
        print(f"{slug}: 決勝 session_key={key}")
        drivers = {d["driver_number"]: d for d in openf1("drivers", f"{slug}/race-drivers.json", session_key=key)}
        laps = openf1("laps", f"{slug}/race-laps.json", session_key=key)
        pits = openf1("pit", f"{slug}/race-pit.json", session_key=key)
        result = openf1("session_result", f"{slug}/race-result.json", session_key=key)
        rc = openf1("race_control", f"{slug}/race-race_control.json", session_key=key)

        by_driver = {}
        for l in laps:
            by_driver.setdefault(l["driver_number"], []).append(l)
        ends = {n: lap_ends(ls) for n, ls in by_driver.items()}
        if not result or not laps:
            raise RuntimeError("決勝の結果か周回のデータがない")
        total = max((r.get("number_of_laps") or 0) for r in result)
        t0 = min(e[1] for e in ends.values() if 1 in e)  # 1 周目を最初に終えた時刻を 0 にする

        # 順位：その周を終えた順番
        pos = {n: {} for n in ends}
        for k in range(1, total + 1):
            done = sorted((e[k], n) for n, e in ends.items() if k in e)
            for i, (_, n) in enumerate(done):
                pos[n][k] = i + 1

        neutral = neutral_periods(rc)
        out = []
        for r in sorted(result, key=lambda r: (r.get("position") is None, r.get("position") or 99)):
            n = r["driver_number"]
            d = drivers.get(n, {})
            e = ends.get(n, {})
            ls = {l["lap_number"]: l for l in by_driver.get(n, [])}
            nl = max(e) if e else 0
            status = "失格" if r.get("dsq") else "出走せず" if r.get("dns") else "リタイア" if r.get("dnf") else "完走"
            # ピット：「ピットを出た周」（is_pit_out_lap）の前の周に入ったとする（2023 モナコは pit が空なので、こちらにそろえる）
            # 赤旗の周は、ピットレーンに並んでから出ただけなので外す。ピットレーンにいた時間は pit から取る
            lane = {p["lap_number"]: p.get("pit_duration") for p in pits if p["driver_number"] == n}
            stops = [
                {"lap": k - 1, "lane": round(lane[k - 1], 1) if lane.get(k - 1) and lane[k - 1] < 120 else None}
                for k, l in sorted(ls.items())
                if k >= 2 and l.get("is_pit_out_lap") and not any(r["kind"] == "RED" and r["from"] <= k - 1 <= r["to"] for r in neutral)
            ]
            out.append(
                {
                    "num": n,
                    "code": d.get("name_acronym"),
                    "name": d.get("full_name") or d.get("broadcast_name"),
                    "team": d.get("team_name"),
                    "color": "#" + (d.get("team_colour") or "888888"),
                    "finish": r.get("position"),
                    "status": status,
                    "laps": r.get("number_of_laps") or nl,
                    # 公式の記録（評価用）：完走した人の合計タイムと、1 位との差
                    "duration": r.get("duration") if isinstance(r.get("duration"), (int, float)) else None,
                    "gapToLeader": r.get("gap_to_leader") if isinstance(r.get("gap_to_leader"), (int, float)) else None,
                    # 周ごと（添字 0 が 1 周目）
                    "end": [round(e[k] - t0, 3) if k in e else None for k in range(1, nl + 1)],
                    # 周を終えた時刻を使えなかった周（赤旗のあとの乱れた記録など）は、周回タイムも出さない
                    "lapTime": [ls.get(k, {}).get("lap_duration") if k in e else None for k in range(1, nl + 1)],
                    "pos": [pos[n].get(k) for k in range(1, nl + 1)] if n in pos else [],
                    "pits": stops,
                }
            )
        data = {
            "id": slug,
            "title": meta["title"].replace("予選", "決勝"),
            "date": race["date_start"][:10],
            "laps": total,
            "neutral": neutral,
            "drivers": out,
            "source": {"openf1": f"https://api.openf1.org/v1/laps?session_key={key}", "fetched": time.strftime("%Y-%m-%d")},
        }
        (OUT / f"{slug}-race.json").write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")))
        missing = sum(x is None for d in out for x in d["end"])
        print(f"  {total} 周・{len(out)} 人・通過時刻の欠け {missing}・中立 {data['neutral']}")


if __name__ == "__main__":
    main()
