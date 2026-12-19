"""有名な予選の最速ラップを OpenF1 から取り、位置でそろえて public/data/<予選>.json に書き出す

- OpenF1（https://openf1.org、CC BY-NC-SA 4.0、非公式・非商用）の sessions・drivers・laps・car_data・location
- コーナー番号と位置は MultiViewer のコース情報（https://api.multiviewer.app、FastF1 も使っているもの）
- 生データは data/raw/ にキャッシュする（Git 管理外）。リクエストは 2 秒おき

位置のそろえ方：
1. ポール（その予選でいちばん速い人）の最速ラップの軌跡を基準線（コース図）にする（座標の単位は 0.1 m）
2. 各ドライバーの「スタートからの距離 s」は、公式の周回の始まりから終わりまで速度を積分して出し、
   基準線の長さ L に合うよう伸び縮みさせる。位置を基準線に射影した距離との差の中央値 δ を足して、
   基準線（コーナーの位置）にそろえる（位置の射影だけでは時刻がぶれ、積分だけでは遅いコーナーで差がとぶ。align を参照）
3. s の 10 m 刻みで時刻・速度・スロットル・ブレーキ・ギアを補間して書き出す。時刻の最後は公式の周回タイムに一致する
4. コーナー（MultiViewer）の位置は基準線に射影して s にする

使い方：uv run python scripts/fetch.py [--refresh] [予選のキー ...]
- 引数なし：OpenF1 にある 2023 年以降の予選（終わったもの）を全部。SESSIONS の有名な予選には説明（note）がつく
- --refresh：予選の一覧を取り直す（新しいシーズンのレースを足すとき。年に 1 回くらいでよい）
"""

import bisect
import json
import math
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
RAW = ROOT / "data" / "raw"
OUT = ROOT / "public" / "data"
UA = "advent-2026/f1-ghost-lap (https://github.com/zzzzico12/claude)"
STEP = 10.0  # 書き出す距離の刻み（m）
DRIFT_WIN = float(__import__("os").environ.get("DRIFT_WIN", "0"))  # 距離のずれのなめらかな補正の幅（秒）。0 は一定の δ だけ（既定。なめらかな補正は 2・4・8 秒で試したが、Δt のギザギザが増えた）。負は補正なし（評価用）

# 有名な予選（OpenF1 の session_key）
SESSIONS = {
    "2023-monaco": {"key": 9090, "title": "2023 モナコGP 予選", "note": "フェルスタッペンが最後の1周でアロンソを0.084秒上回ったポール"},
    "2024-canada": {"key": 9527, "title": "2024 カナダGP 予選", "note": "ラッセルとフェルスタッペンが1:12.000の同タイム。先に出したラッセルがポール"},
    "2024-monaco": {"key": 9519, "title": "2024 モナコGP 予選", "note": "ルクレールの母国ポール"},
    "2024-japan": {"key": 9492, "title": "2024 日本GP 予選", "note": "鈴鹿でレッドブルの1-2"},
    "2024-britain": {"key": 9554, "title": "2024 イギリスGP 予選", "note": "雨上がりのシルバーストンでメルセデスの1-2"},
    "2025-japan": {"key": 10002, "title": "2025 日本GP 予選", "note": "フェルスタッペンがノリスを0.012秒差で上回ったポール"},
}

# コースの短い名前（OpenF1 の circuit_short_name）→ キーに使う英字・日本語のグランプリ名
CIRCUITS = {
    "Sakhir": ("bahrain", "バーレーンGP"),
    "Jeddah": ("saudi", "サウジアラビアGP"),
    "Melbourne": ("australia", "オーストラリアGP"),
    "Suzuka": ("japan", "日本GP"),
    "Shanghai": ("china", "中国GP"),
    "Miami": ("miami", "マイアミGP"),
    "Imola": ("imola", "エミリア・ロマーニャGP"),
    "Monte Carlo": ("monaco", "モナコGP"),
    "Catalunya": ("spain", "スペインGP"),
    "Madring": ("madrid", "マドリードGP"),
    "Montreal": ("canada", "カナダGP"),
    "Spielberg": ("austria", "オーストリアGP"),
    "Silverstone": ("britain", "イギリスGP"),
    "Hungaroring": ("hungary", "ハンガリーGP"),
    "Spa-Francorchamps": ("belgium", "ベルギーGP"),
    "Zandvoort": ("netherlands", "オランダGP"),
    "Monza": ("italy", "イタリアGP"),
    "Baku": ("azerbaijan", "アゼルバイジャンGP"),
    "Singapore": ("singapore", "シンガポールGP"),
    "Austin": ("usa", "アメリカGP"),
    "Mexico City": ("mexico", "メキシコシティGP"),
    "Interlagos": ("brazil", "サンパウロGP"),
    "Las Vegas": ("lasvegas", "ラスベガスGP"),
    "Lusail": ("qatar", "カタールGP"),
    "Yas Marina Circuit": ("abudhabi", "アブダビGP"),
    "Kuala Lumpur": ("malaysia", "マレーシアGP"),
}
FIRST_YEAR = 2023  # OpenF1 のデータがあるのは 2023 年から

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
            with urllib.request.urlopen(req, timeout=60) as r:
                data = json.loads(r.read().decode("utf-8"))
            cache.parent.mkdir(parents=True, exist_ok=True)
            cache.write_text(json.dumps(data))
            return data
        except urllib.error.HTTPError as e:
            if e.code == 404 and "api.openf1.org" in url:  # OpenF1 は「該当なし」を 404 で返す
                cache.parent.mkdir(parents=True, exist_ok=True)
                cache.write_text("[]")
                return []
            if e.code == 404:  # MultiViewer に新しいコース（2026 のマドリードなど）がないときは、やり直さない
                return None
            print(f"  retry {attempt + 1}: {e}", file=sys.stderr)
            time.sleep(10 * (attempt + 1))
        except Exception as e:  # 429・一時的なエラーは待ってやり直す
            print(f"  retry {attempt + 1}: {e}", file=sys.stderr)
            time.sleep(10 * (attempt + 1))
    raise RuntimeError(f"取得できませんでした: {url}")


def openf1(path: str, cache: str, **params):
    q = "&".join(f"{k}{v}" if k.endswith((">", "<")) else f"{k}={v}" for k, v in params.items())
    return get(f"https://api.openf1.org/v1/{path}?{q}", RAW / cache)


def all_sessions(refresh=False):
    """2023 年以降の終わった予選。キー → {key, title, note?}。日付の順"""
    out = {}
    now = time.time()
    for year in range(FIRST_YEAR, time.gmtime().tm_year + 1):
        cache = RAW / f"sessions-{year}.json"
        if refresh and cache.exists():
            cache.unlink()
        for x in get(f"https://api.openf1.org/v1/sessions?year={year}&session_name=Qualifying", cache):
            # 中止になった予選と、終わって間もない（データがそろっていないかもしれない）予選は外す
            if x.get("is_cancelled") or not x.get("date_end") or ts(x["date_end"]) > now - 6 * 3600:
                continue
            slug, ja = CIRCUITS.get(x["circuit_short_name"], (re.sub(r"[^a-z]+", "", x["circuit_short_name"].lower()), x["country_name"] + "GP"))
            out[f"{year}-{slug}"] = {"key": x["session_key"], "title": f"{year} {ja} 予選", "date": x["date_start"]}
    for slug, meta in SESSIONS.items():  # 有名な予選は説明つき
        out[slug] = out.get(slug, {}) | meta | {"featured": True}
    return dict(sorted(out.items(), key=lambda kv: kv[1].get("date", "")))


def ts(s: str) -> float:
    return datetime.fromisoformat(s).timestamp()


def iso(t: float) -> str:
    return datetime.fromtimestamp(t, timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%f")


class Line:
    """基準線（閉じた折れ線）。座標は m"""

    def __init__(self, pts):
        self.p = pts + [pts[0]]
        self.cum = [0.0]
        for i in range(len(self.p) - 1):
            self.cum.append(self.cum[-1] + math.dist(self.p[i], self.p[i + 1]))
        self.L = self.cum[-1]
        self.n = len(self.p) - 1

    def project_seg(self, q, i):
        (ax, ay), (bx, by) = self.p[i], self.p[i + 1]
        dx, dy = bx - ax, by - ay
        l2 = dx * dx + dy * dy or 1e-9
        u = max(0.0, min(1.0, ((q[0] - ax) * dx + (q[1] - ay) * dy) / l2))
        d = math.hypot(ax + u * dx - q[0], ay + u * dy - q[1])
        return d, self.cum[i] + u * (self.cum[i + 1] - self.cum[i])

    def project(self, q, near: float | None, window=600.0):
        """q に最も近い基準線上の距離 s。near があればその前後 window m だけを探す"""
        best = (1e18, 0.0)
        for i in range(self.n):
            if near is not None:
                mid = (self.cum[i] + self.cum[i + 1]) / 2
                d = (mid - near) % self.L
                if min(d, self.L - d) > window:
                    continue
            best = min(best, self.project_seg(q, i))
        return best[1], best[0]

    def at(self, s):
        s %= self.L
        i = max(0, min(self.n - 1, bisect.bisect_right(self.cum, s) - 1))
        seg = self.cum[i + 1] - self.cum[i] or 1e-9
        u = (s - self.cum[i]) / seg
        (ax, ay), (bx, by) = self.p[i], self.p[i + 1]
        return ax + u * (bx - ax), ay + u * (by - ay)


def interp(x, xs, ys):
    """xs は増加列。範囲外は端の値"""
    if x <= xs[0]:
        return ys[0]
    if x >= xs[-1]:
        return ys[-1]
    j = bisect.bisect_right(xs, x)
    x0, x1 = xs[j - 1], xs[j]
    return ys[j - 1] + (ys[j] - ys[j - 1]) * (x - x0) / ((x1 - x0) or 1e-9)


def lap_window(slug, key, lap, num):
    t0 = ts(lap["date_start"])
    t1 = t0 + lap["lap_duration"]
    a, b = iso(t0 - 3), iso(t1 + 3)
    loc = openf1("location", f"{slug}/loc-{num}-{lap['lap_number']}.json", session_key=key, driver_number=num, **{"date>": a, "date<": b})
    car = openf1("car_data", f"{slug}/car-{num}-{lap['lap_number']}.json", session_key=key, driver_number=num, **{"date>": a, "date<": b})
    loc = [(ts(r["date"]), r["x"] / 10, r["y"] / 10) for r in loc if r.get("x") is not None]
    # 位置が (0, 0) の点（電波が切れたとき）は捨てる
    loc = [r for r in loc if not (r[1] == 0 and r[2] == 0)]
    car = [(ts(r["date"]), r) for r in car]
    loc.sort()
    car.sort(key=lambda r: r[0])
    return t0, t1, loc, car


def align(line: Line, t0, t1, loc, car, official):
    """1 周を距離でそろえる。戻り値：s の刻みごとの値と、診断用の数字

    距離は速度を時間で積分して出す（FastF1 と同じ考え方）。位置（x・y）を基準線に射影する方法は、
    位置の時刻が約 0.27 秒ごとにぶれるので、タイム差のグラフが ±0.1 秒以上ギザギザになった。
    速度はなめらかなので、積分した距離から作る時刻もなめらかになる。1 周の始まりと終わりは
    公式の周回の時刻（date_start と lap_duration）で、積分した距離が基準線の長さ L になるよう伸び縮みさせる。
    射影した距離は、積分した距離がどれくらい合っているかの確認（診断）にだけ使う
    """
    L = line.L
    t1 = t0 + official
    ct = [c[0] for c in car]
    v = [float(c[1].get("speed") or 0) / 3.6 for c in car]
    if ct[0] > t0 or ct[-1] < t1:
        return None, {"reason": "1周ぶんの車のデータがそろっていない"}
    # 公式の始まり・終わりの時刻を区切りに入れて、車のデータの全体（前後 3 秒の余白つき）を台形で積分
    knots = sorted(set([t0, t1] + ct))
    vk = [interp(x, ct, v) for x in knots]
    cum = [0.0]
    for i in range(1, len(knots)):
        cum.append(cum[-1] + (vk[i] + vk[i - 1]) / 2 * (knots[i] - knots[i - 1]))
    c0, c1 = interp(t0, knots, cum), interp(t1, knots, cum)
    if c1 - c0 < L / 2:  # 速度が 0 のまま記録されている（2023 サウジアラビアの 1 人など）
        return None, {"reason": "速度のデータが欠けている"}
    k = L / (c1 - c0)
    s_int = [(c - c0) * k for c in cum]  # 公式の始まりで 0、終わりで L

    # 位置を基準線に射影した距離と比べ、そのドライバーの距離の「ずれ」δ を出す（1 周の中の点の中央値）。
    # δ は主に公式の周回の始まりの時刻の誤差から来る。δ を足して、基準線（コーナー）の距離にそろえる
    errs = []
    terr = []
    s_prev = None
    for t, x, y in loc:
        sp, _ = line.project((x, y), s_prev)
        s_prev = sp
        if knots[0] <= t <= knots[-1]:
            e = (sp - interp(t, knots, s_int) + L / 2) % L - L / 2
            terr.append((t, e))
            if t0 + 1 < t < t1 - 1:
                errs.append(e)
    delta = sorted(errs)[len(errs) // 2]
    if DRIFT_WIN > 0:
        # 積分した距離は 1 周の中で少しずつずれる（速度の誤差がたまる）。前後 DRIFT_WIN 秒の
        # 差の中央値をなめらかな補正にする（1 点ごとの位置のぶれは中央値で消える）
        tts = [e[0] for e in terr]

        def corr(x):
            lo, hi = bisect.bisect_left(tts, x - DRIFT_WIN), bisect.bisect_right(tts, x + DRIFT_WIN)
            w = sorted(e[1] for e in terr[lo:hi])
            return w[len(w) // 2] if w else delta

        s_line = [s + corr(x) for s, x in zip(s_int, knots)]
        for i in range(1, len(s_line)):  # 単調にする
            s_line[i] = max(s_line[i], s_line[i - 1] + 1e-3)
    elif DRIFT_WIN < 0:  # 評価用：補正なし（速度の積分だけ）
        s_line = list(s_int)
    else:
        s_line = [s + delta for s in s_int]
    if s_line[0] > 0 or s_line[-1] < L:
        return None, {"reason": "1周ぶんの距離がそろっていない"}

    # 基準線の距離 0 と L を通った時刻。その間を 1 周とし、公式の周回タイムに合わせて伸び縮みさせる（ずれは数ミリ秒）
    ta, tb = interp(0, s_line, knots), interp(L, s_line, knots)
    kt = official / (tb - ta)
    grid = [i * STEP for i in range(int(L // STEP) + 1)] + [L]
    tt = [round((interp(s, s_line, knots) - ta) * kt, 3) for s in grid]
    tt[0], tt[-1] = 0.0, round(official, 3)
    cs = [interp(x, knots, s_line) for x in ct]
    res = sorted(abs(e - delta) for e in errs)

    def col(name):
        return [float(c[1].get(name) or 0) for c in car]

    def on_grid(vals, nearest=False):
        out = []
        for s in grid:
            if nearest:
                j = bisect.bisect_left(cs, s)
                if j > 0 and (j >= len(cs) or abs(cs[j - 1] - s) <= abs(cs[j] - s)):
                    j -= 1
                out.append(vals[j])
            else:
                out.append(interp(s, cs, vals))
        return out

    speed = [round(x) for x in on_grid(col("speed"))]
    thr = [round(x) for x in on_grid(col("throttle"))]
    rpm = [round(x / 10) * 10 for x in on_grid(col("rpm"))]
    # DRS：10・12・14 が開いている（8 は「次で使える」）
    drs = [1 if x >= 10 else 0 for x in on_grid(col("drs"), nearest=True)]
    gear = [int(x) for x in on_grid(col("n_gear"), nearest=True)]
    brk_raw = [1 if (c[1].get("brake") or 0) > 0 else 0 for c in car]
    brk = [int(x) for x in on_grid(brk_raw, nearest=True)]
    # ブレーキを踏み始めた位置：踏んでいない最後の点と、踏んだ最初の点の間（中点）。
    # 前後の点の間隔の半分を、位置の不確かさとする
    brakes = []
    for i in range(1, len(car)):
        if brk_raw[i] and not brk_raw[i - 1] and 0 <= cs[i] <= L:
            brakes.append([round((cs[i] + cs[i - 1]) / 2, 1), round((cs[i] - cs[i - 1]) / 2, 1)])

    return {
        "t": tt,
        "v": speed,
        "thr": thr,
        "rpm": rpm,
        "drs": drs,
        "brk": brk,
        "gear": gear,
        "brakes": brakes,
    }, {
        "official": official,
        "scale": round(k, 5),
        "delta": round(delta, 1),
        "timeScale": round(kt, 5),
        "posErrMedian": round(res[len(res) // 2], 1),
        "posErrP95": round(res[int(len(res) * 0.95)], 1),
        "locHz": round(len(loc) / (loc[-1][0] - loc[0][0]), 2),
        "carHz": round(len(car) / (car[-1][0] - car[0][0]), 2),
    }


def estimate_corners(v, L):
    """ポールの速度（STEP m 刻み）の谷をコーナーとみなす。前後 150 m の中でいちばん遅く、
    手前の直線の最高速から 30 km/h 以上落ちているところ。番号はスタートから順に振る"""
    w = int(150 / STEP)
    n = len(v)
    out = []
    for i in range(n):
        lo, hi = max(0, i - w), min(n, i + w + 1)
        if v[i] != min(v[lo:hi]) or (out and (i * STEP - out[-1]) < 150):
            continue
        before = max(v[max(0, i - int(600 / STEP)) : i + 1])
        if before - v[i] >= 30:
            out.append(i * STEP)
    return [{"n": k + 1, "letter": "", "s": round(min(s, L), 1), "off": 0.0} for k, s in enumerate(out)]


def sector_bounds(d):
    s1, s2, _ = d["sec"]
    if s1 is None or s2 is None:
        return []
    tt = d["t"]
    grid = [min(i * STEP, d["_L"]) for i in range(len(tt))]
    return [round(interp(s1, tt, grid), 1), round(interp(s1 + s2, tt, grid), 1)]


INDEX_KEYS = ("id", "title", "note", "circuit", "date", "featured")


def main():
    args = sys.argv[1:]
    sessions = all_sessions(refresh="--refresh" in args)
    slugs = [a for a in args if not a.startswith("--")] or list(sessions)
    OUT.mkdir(parents=True, exist_ok=True)
    index = []
    failed = []
    for slug, meta in sessions.items():
        prev = OUT / f"{slug}.json"
        if slug not in slugs:
            if prev.exists():
                d = json.loads(prev.read_text())
                index.append({k: d.get(k) for k in INDEX_KEYS} | {"drivers": len(d["drivers"])})
            continue
        try:
            data = build(slug, meta)
        except Exception as e:  # データが欠けている予選は飛ばす（ほかの予選は続ける）
            print(f"  失敗：{e}", file=sys.stderr)
            failed.append(slug)
            continue
        prev.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")))
        index.append({k: data.get(k) for k in INDEX_KEYS} | {"drivers": len(data["drivers"])})
        # 一覧は 1 つ終わるごとに書く（途中で止めても、それまでの分は使える）
        (OUT / "index.json").write_text(json.dumps(index, ensure_ascii=False, indent=1))
    (OUT / "index.json").write_text(json.dumps(index, ensure_ascii=False, indent=1))
    print(f"{len(index)} 予選を書き出した" + (f"（失敗：{', '.join(failed)}）" if failed else ""))


def build(slug, meta):
        key = meta["key"]
        sess = openf1("sessions", f"{slug}/session.json", session_key=key)[0]
        print(f"{slug}: {sess['location']} {sess['date_start'][:10]}")
        drivers = {d["driver_number"]: d for d in openf1("drivers", f"{slug}/drivers.json", session_key=key)}
        laps = openf1("laps", f"{slug}/laps.json", session_key=key)
        # 予選の結果に合わせる：Q1・Q2・Q3 の始まり（レースコントロールの「GREEN LIGHT」）でラップを分け、
        # 各ドライバーの「最後に走ったパートの最速ラップ」を使う。トラックリミットで消されたタイムは外す。
        # （全部の中の最速にすると、2024 カナダのラッセルは Q2 の 1:11.742 になり、Q3 の 1:12.000 の同タイムにならない）
        rc = openf1("race_control", f"{slug}/race_control.json", session_key=key)
        starts = sorted(
            (ts(m["date"]), m["qualifying_phase"]) for m in rc if m.get("qualifying_phase") and "GREEN LIGHT" in m["message"]
        )
        deleted = set()
        for m in rc:
            g = re.match(r"CAR (\d+) .*TIME [\d:.]+ DELETED.* LAP (\d+)", m["message"])
            if g:
                deleted.add((int(g[1]), int(g[2])))

        def phase(lap):
            p = 1
            for t, q in starts:
                if ts(lap["date_start"]) >= t - 5:
                    p = q
            return p

        best = {}
        for lap in laps:
            if not lap.get("lap_duration") or lap.get("is_pit_out_lap"):
                continue
            n = lap["driver_number"]
            if (n, lap["lap_number"]) in deleted:
                continue
            q = phase(lap)
            cur = best.get(n)
            if cur is None or q > cur[0] or (q == cur[0] and lap["lap_duration"] < cur[1]["lap_duration"]):
                best[n] = (q, lap)
        order = [l for q, l in sorted(best.values(), key=lambda x: (-x[0], x[1]["lap_duration"], x[1]["date_start"]))]  # 同タイムは先に出した人が上
        qof = {l["driver_number"]: q for q, l in best.values()}
        if len(order) < 2:
            raise RuntimeError("予選のラップが 2 人分ない")
        pole = order[0]
        year = sess["year"]
        mv = get(f"https://api.multiviewer.app/api/v1/circuits/{sess['circuit_key']}/{year}", RAW / f"{slug}/circuit.json")
        if mv is None:  # コース情報がない新しいコースは、コーナーを速度の谷から推定する（下の estimate_corners）
            mv = {"rotation": 0, "corners": None}

        # 基準線：ポールの最速ラップの位置（スタートからゴールまで）
        t0, t1, loc, _ = lap_window(slug, key, pole, pole["driver_number"])
        pts = [(x, y) for t, x, y in loc if t0 <= t <= t1]
        # 近すぎる点を間引く（射影が安定するように）
        thin = [pts[0]]
        for p in pts[1:]:
            if math.dist(p, thin[-1]) >= 2:
                thin.append(p)
        line = Line(thin)
        print(f"  基準線 {line.L:.0f} m（{len(thin)} 点）")

        out_drivers = []
        for lap in order:
            n = lap["driver_number"]
            d = drivers.get(n, {})
            t0, t1, loc, car = lap_window(slug, key, lap, n)
            if len(loc) < 50 or len(car) < 50:
                print(f"  #{n} データ不足")
                continue
            res, diag = align(line, t0, t1, loc, car, lap["lap_duration"])
            if res is None:
                print(f"  #{n} {diag['reason']}")
                continue
            out_drivers.append(
                {
                    "num": n,
                    "code": d.get("name_acronym"),
                    "name": d.get("full_name") or d.get("broadcast_name"),
                    "team": d.get("team_name"),
                    "color": "#" + (d.get("team_colour") or "888888"),
                    "lap": lap["lap_duration"],
                    "lapNumber": lap["lap_number"],
                    # 公式のセクタータイム（ないときは null）
                    "sec": [lap.get("duration_sector_1"), lap.get("duration_sector_2"), lap.get("duration_sector_3")],
                    "q": qof[n],
                    "diag": diag,
                    "_L": line.L,
                    **res,
                }
            )

        if len(out_drivers) < 2:
            raise RuntimeError("そろえられたラップが 2 人分ない")
        for dr in out_drivers:
            g = dr["diag"]
            print(f"  #{dr['num']} {dr['code']} {dr['lap']:.3f} 伸縮 {g['scale']} δ {g['delta']} m 位置のずれ 中央 {g['posErrMedian']} m・95% {g['posErrP95']} m")

        # コーナー：MultiViewer の位置（0.1 m 単位）を基準線に射影して距離にする
        corners = []
        for c in mv["corners"] or []:
            q = (c["trackPosition"]["x"] / 10, c["trackPosition"]["y"] / 10)
            s, d = line.project(q, None)
            corners.append({"n": c["number"], "letter": c.get("letter") or "", "s": round(s, 1), "off": round(d, 1)})
        corners.sort(key=lambda c: c["s"])
        estimated = mv["corners"] is None
        if estimated:
            corners = estimate_corners(out_drivers[0]["v"], line.L)
            print(f"  コーナーを速度の谷から推定：{len(corners)} か所")

        xy = [line.at(i * STEP) for i in range(int(line.L // STEP) + 1)] + [line.at(line.L)]
        data = {
            "id": slug,
            "title": meta["title"],
            # 説明：有名な予選は手で書いたもの。それ以外はポールと 2 位の差（数字はコードで出す）
            "note": meta.get("note")
            or f"{drivers.get(order[0]['driver_number'], {}).get('name_acronym')}がポール。2位{drivers.get(order[1]['driver_number'], {}).get('name_acronym')}との差は{order[1]['lap_duration'] - order[0]['lap_duration']:.3f}秒"
            + ("。コーナー番号は速度の谷から推定したもの（公式の番号とは違うことがある）" if estimated else ""),
            "cornersEstimated": estimated,
            "featured": bool(meta.get("featured")),
            "circuit": sess["circuit_short_name"],
            "date": sess["date_start"][:10],
            "length": round(line.L, 1),
            "step": STEP,
            "rotation": mv.get("rotation", 0),
            "xy": [[round(x, 1), round(y, 1)] for x, y in xy],
            "corners": corners,
            # セクターの境目（m）：ポールの時刻の表で、S1・S1+S2 の時刻にいた距離
            "sectors": sector_bounds(out_drivers[0]),
            "drivers": out_drivers,
            "source": {
                "openf1": f"https://api.openf1.org/v1/laps?session_key={key}",
                "multiviewer": f"https://api.multiviewer.app/api/v1/circuits/{sess['circuit_key']}/{year}",
                "fetched": time.strftime("%Y-%m-%d"),
            },
        }
        for dr in out_drivers:
            dr.pop("_L", None)
        return data


if __name__ == "__main__":
    main()
