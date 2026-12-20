// 出来事の検出：順位の入れ替わり・ピット・SC・赤旗・リタイア・雨・接戦・ゴールなどを、データからコードで見つける
// AI はここで見つけた出来事と数字だけを使って実況を書く（scripts/commentary.mts）。画面のタイムラインと評価も同じものを使う
import { flagAt, indexRace, lapOf, leaderLap, orderAt, pitLaneStarters, type Race, type RaceIndex } from "./race.js";
import { jaName, jaTeam } from "./names.js";

export type EventKind =
  | "start"
  | "lap1"
  | "overtake"
  | "lead"
  | "pit"
  | "sc"
  | "scEnd"
  | "vsc"
  | "vscEnd"
  | "red"
  | "resume"
  | "penalty"
  | "retire"
  | "fastest"
  | "rain"
  | "dry"
  | "battle"
  | "chase"
  | "color"
  | "standings"
  | "finalLap"
  | "finish";

export interface RaceEvent {
  id: string;
  /** スタートからの秒 */
  t: number;
  /** その時点の先頭の周 */
  lap: number;
  kind: EventKind;
  /** 大事さ：3 = 必ず伝える（首位の交代・SC・赤旗・ゴールなど）、2 = 上位の動き、1 = 中団、0 = 場つなぎ（等倍のときだけ読む） */
  priority: 0 | 1 | 2 | 3;
  drivers: number[];
  /** コードで作った説明（AI に渡す事実。画面のタイムラインにも出す） */
  summary: string;
  /** 実況で使ってよい数字（照合に使う） */
  facts: Record<string, number>;
}

/** ペナルティの理由（レースコントロールの文の「 - 」のあと） */
const PENALTY_REASON: Record<string, string> = {
  "CAUSING A COLLISION": "接触を起こしたこと",
  "SAFETY CAR INFRINGEMENT": "セーフティカー中の違反",
  "LEAVING THE TRACK AND GAINING AN ADVANTAGE": "コースの外を走って有利になったこと",
  "SPEEDING IN THE PIT LANE": "ピットレーンの速度違反",
  "UNSAFE RELEASE": "危険なピットアウト",
  "FORCING ANOTHER DRIVER OFF THE TRACK": "相手をコースの外に押し出したこと",
  "TRACK LIMITS": "トラックリミットの違反",
  "STARTING PROCEDURE INFRINGEMENT": "スタートの手順の違反",
};

const r1 = (x: number) => Math.round(x * 10) / 10;
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

export function detectEvents(race: Race, ix: RaceIndex = indexRace(race)): RaceEvent[] {
  const out: RaceEvent[] = [];
  const name = (n: number) => {
    const d = ix.byNum.get(n);
    return d ? jaName(d.code, d.name) : `#${n}`;
  };
  const posAt = (n: number, t: number) => ix.pos.valueAt(n, t) ?? null;
  const add = (e: Omit<RaceEvent, "id" | "lap"> & { lap?: number }) =>
    out.push({ ...e, lap: e.lap ?? Math.max(1, leaderLap(ix, e.t)), id: "" });

  // 2 周目に入った時刻（先頭）。1 周目の混乱はまとめて扱う
  const lap2 = Math.min(...[...ix.lapStart.values()].map((a) => a[1] ?? Infinity));
  // ピット：OpenF1 の pit の date は、ピットに入ってから 20〜30 秒あと（2024 サンパウロのルクレールは、順位が落ち始めてから 26 秒後）。
  // その前 40 秒・後 45 秒に順位が動いたものは、ピットによるものとみなす
  const pitTimes = new Map<number, number[]>();
  for (const [t, n] of race.pits) pitTimes.set(n, [...(pitTimes.get(n) ?? []), t]);
  const pittedNear = (n: number, t: number, before = 45, after = 40) => (pitTimes.get(n) ?? []).some((p) => p >= t - before && p <= t + after);

  // 出走しなかった車（2024 サンパウロのアルボン・ストロールなど）は、グリッドと 1 周目から外す
  const dns = new Set(race.drivers.filter((d) => d.status === "出走せず").map((d) => d.num));
  // 赤旗の中断：赤旗から、再開（ROLLING / STANDING START）の 2 分後まで。ピットレーンに並んで出ていくだけなので、ピットとは数えない
  const redWindows: [number, number][] = [];
  for (const [t, , , flag] of race.raceControl)
    if (flag === "RED") {
      const res = race.raceControl.find((m) => m[0] > t && /^(ROLLING|STANDING) START$/.test(m[5]));
      redWindows.push([t, (res?.[0] ?? t + 3600) + 120]);
    }
  const inRed = (t: number) => redWindows.some(([a, b]) => t >= a && t <= b);

  // ---- スタート ----
  // ピットレーンからのスタート：スタートの時点でコースの線から離れている車（位置から決める）
  const pitLane = pitLaneStarters(race);
  // ピットスタートの車がいても、後ろの車を繰り上げない
  // グリッドの番号は、出走しなかった車も数えた正式な並び（2024 サンパウロのフェルスタッペンは 17 番手。出走しなかったアルボン・ストロールが前にいた）
  const gridAll = orderAt(ix, -1);
  const slotOf = (n: number) => gridAll.indexOf(n) + 1;
  const grid = gridAll.filter((n) => !dns.has(n));
  const front = grid.map((n) => ({ n, slot: slotOf(n) })).filter((g) => !pitLane.has(g.n)).slice(0, 3);
  add({
    t: 0,
    kind: "start",
    priority: 3,
    drivers: [...front.map((g) => g.n), ...pitLane.keys()],
    summary:
      `スタート。全${race.laps}周。` +
      front.map((g) => `${g.slot === 1 ? "ポールは" : `${g.slot}番手`}${name(g.n)}`).join("、") +
      (pitLane.size ? `。ピットレーンからスタートするのは${[...pitLane.keys()].map(name).join("・")}` : ""),
    facts: { laps: race.laps, ...Object.fromEntries(front.map((g) => [`p${g.slot}`, g.slot])) },
  });

  // ---- 1 周目のまとめ ----
  if (Number.isFinite(lap2)) {
    const after = orderAt(ix, lap2 + 5).filter((n) => !dns.has(n));
    // スタートから 20 秒で 8 つ以上下がった車は外す。コース上で抜かれたのではなく、ピットレーンからのスタートなどで
    // 後ろに回ったため（2025 イギリスのラッセル・ルクレールは 3 秒で 4 番手から 15 番手）
    const at20 = orderAt(ix, 20);
    const pitStart = new Set([...grid.filter((n, i) => at20.indexOf(n) - i >= 8), ...pitLane.keys()]);
    const moves = after
      .filter((n) => !pitStart.has(n))
      .map((n) => ({ n, from: slotOf(n), to: after.indexOf(n) + 1 }))
      .filter((m) => m.from > 0 && !pittedNear(m.n, lap2 + 5, 200, 30)) // 1 周目のあとにピットに入った車（雨のスタートでタイヤを替えた車）は外す
      .map((m) => ({ ...m, d: m.from - m.to }));
    const big = moves.filter((m) => Math.abs(m.d) >= 3).sort((a, b) => Math.abs(b.d) - Math.abs(a.d)).slice(0, 3);
    add({
      t: lap2 + 5,
      kind: "lap1",
      priority: 2,
      drivers: [after[0], ...big.map((m) => m.n)],
      summary:
        `1周目が終わって先頭は${name(after[0])}` +
        (big.length ? `。${big.map((m) => `${name(m.n)}が${m.from}番手から${m.to}番手`).join("、")}` : ""),
      facts: Object.fromEntries(big.flatMap((m, i) => [[`from${i}`, m.from], [`to${i}`, m.to], [`moved${i}`, Math.abs(m.d)]])),
    });
  }

  const cheqT = race.raceControl.find((m) => m[3] === "CHEQUERED")?.[0] ?? Infinity;

  // ---- 順位の入れ替わり ----
  // position の更新は 1 人ずつ届くので、1.5 秒以内のものをまとめ、前後の並びで入れ替わった組を探す
  const cur = new Map<number, number>();
  const rows = race.position;
  let i = 0;
  while (i < rows.length) {
    let j = i;
    while (j + 1 < rows.length && rows[j + 1][0] - rows[j][0] <= 1.5) j++;
    const before = new Map(cur);
    const batch = rows.slice(i, j + 1);
    for (const r of batch) cur.set(r[1], r[2]);
    const t = rows[j][0];
    i = j + 1;
    if (t < lap2 + 5 || t > cheqT) continue; // スタート前・1 周目はまとめで扱う。チェッカーのあと（ゴールした順に並び直す）は数えない
    const flag = flagAt(race, t);
    const changed = [...new Set(batch.map((r) => r[1]))];
    for (const x of changed) {
      const bx = before.get(x),
        ax = cur.get(x);
      if (bx == null || ax == null || ax >= bx) continue; // 上がった人だけ見る
      // x に抜かれた人：前は x より前、今は x より後ろ
      for (const [y, by] of before) {
        const ay = cur.get(y);
        if (y === x || ay == null || !(by < bx && ay > ax)) continue;
        if (pittedNear(y, t) || pittedNear(x, t, 5, 40)) continue; // ピットで順位が入れ替わったもの（ピットの出来事で伝える）
        if (flag === "SC" || flag === "VSC" || flag === "RED") continue; // SC 中の並び替え（ピットや隊列）は数えない
        const lead = ax === 1;
        add({
          t,
          kind: lead ? "lead" : "overtake",
          priority: lead ? 3 : ax <= 3 ? 2 : ax <= 10 ? 1 : 0,
          drivers: [x, y],
          summary: lead ? `${name(x)}が${name(y)}を抜いてトップに` : `${name(x)}が${name(y)}を抜いて${ax}位に`,
          facts: { pos: ax, lost: ay },
        });
      }
    }
  }

  // ---- 首位の交代（ピットなど、抜いた以外で入れ替わったもの） ----
  let leader: number | null = null;
  for (const [t, n, p] of rows) {
    if (p !== 1 || t < lap2) {
      if (p === 1) leader = n;
      continue;
    }
    if (leader != null && n !== leader && !out.some((e) => e.kind === "lead" && Math.abs(e.t - t) < 5)) {
      add({
        t,
        kind: "lead",
        priority: 3,
        drivers: [n, leader],
        summary: `${name(n)}がトップに立つ（${name(leader)}は${pittedNear(leader, t) ? "ピットで" : ""}後退）`,
        facts: { pos: 1 },
      });
    }
    leader = n;
  }

  // ---- ピット ----
  for (const [t, n, lap, dur] of race.pits) {
    if (t < 0) continue;
    const pb = posAt(n, t - 3),
      pa = posAt(n, t + 45);
    const d = num(dur);
    const flag = flagAt(race, t);
    const under = flag === "SC" || flag === "VSC" ? `（${flag === "SC" ? "セーフティカー" : "バーチャルセーフティカー"}の間）` : flag === "RED" ? "（赤旗の中断中）" : "";
    if (flag === "RED" || inRed(t)) continue; // 赤旗の間はピットレーンに並ぶだけ
    add({
      t,
      kind: "pit",
      priority: pb != null && pb <= 3 ? 2 : pb != null && pb <= 10 ? 1 : 0,
      drivers: [n],
      summary:
        `${name(n)}がピットイン${under}` +
        (pb != null ? `。${pb}位から` : "") +
        (pa != null ? `${pa}位で戻る` : "") +
        (d != null && d < 60 ? `。ピットレーン${r1(d)}秒` : ""),
      facts: Object.fromEntries(
        [
          ["lapNo", lap],
          ["before", pb],
          ["after", pa],
          ["lane", d != null && d < 60 ? r1(d) : null],
        ].filter((x) => x[1] != null),
      ) as Record<string, number>,
    });
  }

  // ---- レースコントロール：SC・VSC・赤旗・再開・ペナルティ ----
  let scOn = false;
  for (const [t, lap, , flag, , msg] of race.raceControl) {
    if (t < -30) continue;
    const L = lap ?? undefined;
    if (msg.startsWith("SAFETY CAR DEPLOYED")) {
      scOn = true;
      add({ t, lap: L, kind: "sc", priority: 3, drivers: [], summary: "セーフティカー出動", facts: {} });
    } else if (msg.startsWith("SAFETY CAR IN THIS LAP")) {
      add({ t, lap: L, kind: "scEnd", priority: 2, drivers: [], summary: "セーフティカーはこの周で戻る。まもなく再開", facts: {} });
    } else if (msg.startsWith("VIRTUAL SAFETY CAR DEPLOYED")) {
      add({ t, lap: L, kind: "vsc", priority: 3, drivers: [], summary: "バーチャルセーフティカー", facts: {} });
    } else if (msg.startsWith("VIRTUAL SAFETY CAR ENDING")) {
      add({ t, lap: L, kind: "vscEnd", priority: 2, drivers: [], summary: "バーチャルセーフティカーが終わる", facts: {} });
    } else if (flag === "RED") {
      add({ t, lap: L, kind: "red", priority: 3, drivers: [], summary: "赤旗。レースは中断", facts: {} });
    } else if (/^(ROLLING|STANDING) START$/.test(msg)) {
      add({ t, lap: L, kind: "resume", priority: 3, drivers: [], summary: msg.startsWith("ROLLING") ? "レース再開（セーフティカーの先導で）" : "レース再開（スタンディングスタート）", facts: {} });
    } else if (msg === "TRACK CLEAR" && scOn) {
      scOn = false;
    }
    // 「PENALTY SERVED」（ペナルティを消化した）は数えない
    const served = msg.includes("SERVED");
    const pen = served ? null : (msg.match(/(\d+) SECOND TIME PENALTY FOR CAR (\d+)/) ?? msg.match(/(DRIVE THROUGH|STOP AND GO) PENALTY FOR CAR (\d+)/));
    const black = served ? null : msg.match(/BLACK FLAG FOR CAR (\d+)/);
    const why = PENALTY_REASON[msg.split(" - ").slice(1).join(" - ").trim()];
    if (pen || black) {
      const n = Number(black ? black[1] : pen![2]);
      const p = posAt(n, t);
      const sec = pen && /^\d+$/.test(pen[1]) ? Number(pen[1]) : null;
      add({
        t,
        lap: L,
        kind: "penalty",
        priority: p != null && p <= 10 ? 2 : 1,
        drivers: [n],
        summary: black ? `${name(n)}に黒旗（失格）` : `${name(n)}に${sec != null ? `${sec}秒のタイム` : pen![1] === "DRIVE THROUGH" ? "ドライブスルー" : "ストップ・アンド・ゴー"}ペナルティ${why ? `。理由は${why}` : ""}`,
        facts: Object.fromEntries([["sec", sec], ["pos", p]].filter((x) => x[1] != null)) as Record<string, number>,
      });
    }
  }

  // ---- リタイア：最後に周を終えた時刻 ----
  for (const d of race.drivers) {
    if (d.status !== "リタイア" && d.status !== "失格") continue;
    const laps = race.lapsData.filter((l) => l[0] === d.num && l[2] != null);
    if (!laps.length) continue;
    const last = laps[laps.length - 1];
    const t = (last[2] ?? 0) + (num(last[3]) ?? 60);
    const p = posAt(d.num, t - 5);
    if (d.status === "失格" && out.some((e) => e.kind === "penalty" && e.drivers[0] === d.num)) continue;
    add({
      t,
      kind: "retire",
      priority: p != null && p <= 10 ? 2 : 1,
      drivers: [d.num],
      summary: `${name(d.num)}はここでレースを終える${p != null ? `（${p}位を走っていた）` : ""}`,
      facts: Object.fromEntries([["pos", p], ["lapNo", last[1]]].filter((x) => x[1] != null)) as Record<string, number>,
    });
  }

  // ---- ファステストラップ（10 周目以降の更新） ----
  const ends = race.lapsData
    .filter((l) => l[2] != null && num(l[3]) != null && l[1] > 1 && !l[4])
    .map((l) => ({ n: l[0], lap: l[1], t: l[2]! + l[3]!, d: l[3]! }))
    .sort((a, b) => a.t - b.t);
  // 路面が乾いていくレースでは何度も更新されるので、0.5 秒以上縮めたときと、最後の 10 周の更新だけ
  let best = Infinity;
  for (const e of ends) {
    if (e.d < best) {
      const big = best - e.d >= 0.5 || e.lap > race.laps - 10;
      best = e.d;
      if (big && e.lap >= 10 && flagAt(race, e.t) === "GREEN")
        add({
          t: e.t,
          kind: "fastest",
          priority: 1,
          drivers: [e.n],
          summary: `${name(e.n)}がファステストラップ。${Math.floor(e.d / 60)}分${(e.d % 60).toFixed(3)}秒`,
          facts: { min: Math.floor(e.d / 60), sec: Math.round((e.d % 60) * 1000) / 1000 },
        });
    }
  }

  // ---- 雨の降り始め・やみ（2 回続けて同じ値になったら） ----
  let rain: number | null = null;
  const w = race.weather;
  for (let k = 1; k < w.length; k++) {
    const [t, v] = w[k];
    if (v == null || v !== w[k - 1][1]) continue;
    if (rain == null) rain = v;
    else if (v !== rain && t > 0) {
      rain = v;
      add({ t, kind: v ? "rain" : "dry", priority: 2, drivers: [], summary: v ? "雨が降り始めた" : "雨がやんだ", facts: {} });
    }
  }

  // ---- 接戦：上位 10 人の前との差が 1 秒以内で 3 周続いた ----
  const lastBattle = new Map<string, number>();
  for (let lap = 3; lap <= race.laps; lap++) {
    const t = Math.min(...race.drivers.map((d) => ix.lapStart.get(d.num)?.[lap - 1] ?? Infinity));
    if (!Number.isFinite(t) || flagAt(race, t) !== "GREEN") continue;
    const order = orderAt(ix, t + 20).slice(0, 10);
    for (let k = 1; k < order.length; k++) {
      const n = order[k],
        ahead = order[k - 1];
      const close = [0, 1, 2].every((b) => {
        const tt = race.drivers.map((d) => ix.lapStart.get(d.num)?.[lap - 1 - b] ?? Infinity).reduce((a, x) => Math.min(a, x), Infinity) + 20;
        const iv = num(ix.interval.valueAt(n, tt));
        return iv != null && iv < 1 && orderAt(ix, tt)[k - 1] === ahead;
      });
      const key = `${ahead}-${n}`;
      if (close && (lastBattle.get(key) ?? -99) < lap - 10) {
        lastBattle.set(key, lap);
        const iv = num(ix.interval.valueAt(n, t + 20))!;
        add({
          t: t + 20,
          lap,
          kind: "battle",
          priority: k <= 2 ? 2 : 1,
          drivers: [n, ahead],
          summary: `${k + 1}位${name(n)}が${k}位${name(ahead)}の${r1(iv) < 0.1 ? "すぐ後ろ（0.1秒未満）" : `${r1(iv)}秒後ろ`}。1秒以内が3周続く`,
          facts: { pos: k + 1, ahead: k, gap: Math.max(0.1, r1(iv)), laps3: 3, within: 1 },
        });
      }
    }
  }

  // ---- 追い上げ：上位 6 人で、前との差が 3 周で 1.5 秒以上縮み、1〜3 秒になった（1 秒以内は接戦で扱う） ----
  const lapT = (lap: number) => race.drivers.reduce((a, d) => Math.min(a, ix.lapStart.get(d.num)?.[lap - 1] ?? Infinity), Infinity) + 20;
  const lastChase = new Map<string, number>();
  for (let lap = 6; lap <= race.laps; lap++) {
    const t = lapT(lap),
      t0 = lapT(lap - 3);
    if (!Number.isFinite(t) || !Number.isFinite(t0)) continue;
    if ([0, 1, 2, 3].some((b) => flagAt(race, lapT(lap - b)) !== "GREEN")) continue;
    const order = orderAt(ix, t).slice(0, 6),
      order0 = orderAt(ix, t0);
    for (let k = 1; k < order.length; k++) {
      const n = order[k],
        ahead = order[k - 1];
      if (order0.indexOf(ahead) !== order0.indexOf(n) - 1) continue; // 3 周前も同じ相手の後ろ
      if (pittedNear(n, t, t - t0 + 60, 10) || pittedNear(ahead, t, t - t0 + 60, 10)) continue;
      const a = num(ix.interval.valueAt(n, t0)),
        b = num(ix.interval.valueAt(n, t));
      if (a == null || b == null || a - b < 1.5 || b < 1 || b > 3) continue;
      const key = `${ahead}-${n}`;
      if ((lastChase.get(key) ?? -99) >= lap - 8) continue;
      lastChase.set(key, lap);
      add({
        t,
        lap,
        kind: "chase",
        priority: k <= 2 ? 2 : 1,
        drivers: [n, ahead],
        summary: `${k + 1}位${name(n)}が${k}位${name(ahead)}を追い上げる。前との差は3周で${r1(a)}秒から${r1(b)}秒に`,
        facts: { pos: k + 1, ahead: k, from: r1(a), to: r1(b), laps3: 3 },
      });
    }
  }

  // ---- 5 周ごとの順位と差（AI に状況を渡すため。実況はしなくてよい） ----
  for (let lap = 5; lap < race.laps; lap += 5) {
    const t = Math.min(...race.drivers.map((d) => ix.lapStart.get(d.num)?.[lap] ?? Infinity));
    if (!Number.isFinite(t)) continue;
    const order = orderAt(ix, t + 15).slice(0, 5);
    const gaps = order.map((n) => num(ix.gap.valueAt(n, t + 15)));
    add({
      t: t + 15,
      lap: lap + 1,
      kind: "standings",
      priority: 1,
      drivers: order,
      summary: `${lap}周を終えて：` + order.map((n, k) => `${k + 1}位${name(n)}${k && gaps[k] != null ? `（${r1(gaps[k]!)}秒差）` : ""}`).join("、"),
      facts: { lapNo: lap, ...Object.fromEntries(order.flatMap((_, k) => [[`p${k + 1}`, k + 1], ...(k && gaps[k] != null ? [[`g${k + 1}`, r1(gaps[k]!)]] : [])])) },
    });
  }

  // ---- 最終周・ゴール ----
  const lastStart = Math.min(...race.drivers.map((d) => ix.lapStart.get(d.num)?.[race.laps - 1] ?? Infinity));
  if (Number.isFinite(lastStart)) {
    const o = orderAt(ix, lastStart + 2);
    add({ t: lastStart + 2, lap: race.laps, kind: "finalLap", priority: 2, drivers: [o[0]], summary: `ファイナルラップ。先頭は${name(o[0])}`, facts: { lapNo: race.laps } });
  }
  const cheq = race.raceControl.find((m) => m[3] === "CHEQUERED");
  const podium = race.drivers.filter((d) => d.finish != null && d.finish <= 3).sort((a, b) => a.finish! - b.finish!);
  if (cheq && podium.length) {
    const g2 = num(podium[1]?.gapToLeader),
      g3 = num(podium[2]?.gapToLeader);
    add({
      t: cheq[0],
      lap: race.laps,
      kind: "finish",
      priority: 3,
      drivers: podium.map((d) => d.num),
      summary: `チェッカー。優勝は${name(podium[0].num)}` + podium.slice(1).map((d, k) => `、${k + 2}位${name(d.num)}`).join("") + (g2 != null ? `。${name(podium[0].num)}と2位${name(podium[1].num)}の差は${r1(g2)}秒` : "") +
        (g3 != null ? `、3位${name(podium[2].num)}は優勝から${r1(g3)}秒差` : ""),
      facts: Object.fromEntries([["p1", 1], ["p2", 2], ["p3", 3], ["g2", g2 != null ? r1(g2) : null], ["g3", g3 != null ? r1(g3) : null]].filter((x) => x[1] != null)) as Record<string, number>,
    });
  }

  // 順位の記録のちらつき：A が B を抜いて 10 秒以内に B が A を抜き返したものは、両方とも外す
  const passes = out.filter((e) => e.kind === "overtake" || e.kind === "lead");
  const flicker = new Set<RaceEvent | Omit<RaceEvent, "id">>();
  for (const a of passes)
    for (const b of passes)
      if (a !== b && b.t >= a.t && b.t - a.t <= 10 && a.drivers[0] === b.drivers[1] && a.drivers[1] === b.drivers[0]) {
        flicker.add(a);
        flicker.add(b);
      }
  for (let k = out.length - 1; k >= 0; k--) if (flicker.has(out[k])) out.splice(k, 1);

  // ---- 場つなぎの材料（大事さ 0）：出来事のない時間も実況が途切れないように、先頭の 1 周を 10 に分けて、その時点の状況を渡す ----
  // 先頭の周回と前の周との差・順番に回すドライバー 1 人の前後の差・いちばん近い 2 台・残り周回とピットの回数・天気・2 台の周回タイムの比べ・3 周での差の変化
  const busyAt = out.filter((e) => e.priority >= 1).map((e) => e.t);
  const nearBusy = (t: number) => busyAt.some((x) => Math.abs(x - t) < 5);
  const retireT = new Map(out.filter((e) => e.kind === "retire").map((e) => [e.drivers[0], e.t]));
  // 黒旗（失格）の車も、その時刻から外す（2024 サンパウロのヒュルケンベルグは赤旗の中断中に失格）
  for (const m of race.raceControl) {
    const bf = m[5].match(/BLACK FLAG FOR CAR (\d+)/);
    if (bf && !retireT.has(Number(bf[1]))) retireT.set(Number(bf[1]), m[0]);
  }
  const running = (t: number) => orderAt(ix, t).filter((n) => !dns.has(n) && !((retireT.get(n) ?? Infinity) <= t));
  const team = (n: number) => jaTeam(ix.byNum.get(n)?.team ?? "");
  const lapsOf = new Map<number, Race["lapsData"]>();
  for (const l of race.lapsData) lapsOf.set(l[0], [...(lapsOf.get(l[0]) ?? []), l]);
  for (const a of lapsOf.values()) a.sort((x, y) => x[1] - y[1]);
  /** t までに走り終えた最後の周のタイム（ピットから出た周は除く） */
  const lastLap = (n: number, t: number): number | null => {
    let d: number | null = null;
    for (const l of lapsOf.get(n) ?? []) if (l[2] != null && l[3] != null && l[2] + l[3] <= t) d = l[1] > 1 && !l[4] ? l[3] : null;
    return d;
  };
  const lapText = (d: number) => ({ text: `${Math.floor(d / 60)}分${(d % 60).toFixed(3)}秒`, facts: { min: Math.floor(d / 60), sec: Math.round((d % 60) * 1000) / 1000 } });
  // 前との差。60 秒を超えるものは、周回遅れや止まった車の古い値なので使わない（2024 サンパウロのヒュルケンベルグの 237.5 秒）
  const ivAt = (n: number, t: number) => {
    const v = num(ix.interval.valueAt(n, t));
    return v == null || v > 60 ? null : r1(v);
  };
  // 赤旗で止まっている間（再開まで。ピットの判定に使う inRed は再開の 2 分後まで）
  const stopped = (t: number) => redWindows.some(([a, b]) => t >= a && t <= b - 120);
  let rot = 0;
  const usedPair = new Map<string, number>();
  /** 順番に回すドライバー：2 位から最後尾まで、7 つずつ飛ばして回す */
  const focus = (t: number, lap: number, order: number[], neutral: boolean) => {
    for (let tries = 0; tries < order.length; tries++) {
      const p = 2 + ((rot++ * 7) % Math.max(1, order.length - 1));
      const n = order[p - 1];
      if (n == null || pittedNear(n, t, 40, 40)) continue;
      const ahead = order[p - 2],
        behind = order[p];
      const g = neutral ? null : ivAt(n, t),
        gb = neutral || behind == null ? null : ivAt(behind, t);
      const lt = neutral ? null : lastLap(n, t);
      const facts: Record<string, number> = { pos: p, ahead: p - 1 };
      if (behind != null) facts.behind = p + 1;
      if (g != null) facts.g = g;
      if (gb != null) facts.gb = gb;
      if (lt != null) Object.assign(facts, lapText(lt).facts);
      return {
        drivers: [n, ahead, ...(behind != null ? [behind] : [])],
        summary:
          `${p}位は${team(n)}の${name(n)}` +
          (g != null ? `。前の${p - 1}位${name(ahead)}とは${g}秒` : `。前は${name(ahead)}`) +
          (behind != null ? (gb != null ? `、後ろの${p + 1}位${name(behind)}とは${gb}秒` : `、後ろは${name(behind)}`) : "") +
          (lt != null ? `。前の周は${lapText(lt).text}` : ""),
        facts,
      };
    }
    return null;
  };
  const leaderStart = (lap: number) => race.drivers.reduce((a, d) => Math.min(a, ix.lapStart.get(d.num)?.[lap - 1] ?? Infinity), Infinity);
  let trendRot = 0;
  // 1 周目：まだ差もタイムもないので、その時点の並びだけ
  for (const t of [25, 45, 65, 85]) {
    if (t >= lap2 - 5 || nearBusy(t)) continue;
    const order = running(t);
    if (order.length < 3) continue;
    const f = t === 45 || t === 85 ? focus(t, 1, order, true) : { drivers: order.slice(0, 3), summary: `オープニングラップ。いま先頭は${name(order[0])}、2番手${name(order[1])}、3番手${name(order[2])}`, facts: { lapNo: 1, p1: 1, p2: 2, p3: 3 } };
    if (f) add({ t, lap: 1, kind: "color", priority: 0, ...f });
  }
  for (let lap = 2; lap <= race.laps; lap++) {
    const t0 = leaderStart(lap),
      t1 = lap < race.laps ? leaderStart(lap + 1) : t0 + 90;
    if (!Number.isFinite(t0) || !Number.isFinite(t1) || t1 <= t0) continue;
    const dur = Math.min(t1 - t0, 240);
    for (let k = 0; k < 10; k++) {
      const t = Math.round((t0 + (dur * (k + 0.5)) / 10) * 10) / 10;
      if (t > cheqT - 5 || nearBusy(t) || stopped(t)) continue;
      const flag = flagAt(race, t);
      const neutral = flag === "SC" || flag === "VSC";
      const fl = flag === "SC" ? "セーフティカー" : "バーチャルセーフティカー";
      const order = running(t);
      if (order.length < 3) continue;
      let f: { drivers: number[]; summary: string; facts: Record<string, number> } | null = null;
      if (k === 0) {
        const [a, b, c] = order;
        if (neutral) f = { drivers: [a, b, c], summary: `${fl}の先導で${lap}周目。先頭${name(a)}、2番手${name(b)}、3番手${name(c)}`, facts: { lapNo: lap, p1: 1, p2: 2, p3: 3 } };
        else {
          const lt = lastLap(a, t),
            g = ivAt(b, t),
            gp = ivAt(b, t - dur);
          // 1 周前からの差の変化。ピットをはさんだもの（2025 イギリスの「1周で23.1秒縮まった」）は出さない
          const d = g != null && gp != null && Math.abs(g - gp) < 3 && !pittedNear(a, t, dur + 40, 40) && !pittedNear(b, t, dur + 40, 40) ? r1(g - gp) : null;
          f = {
            drivers: [a, b],
            summary:
              `${lap}周目。先頭は${team(a)}の${name(a)}` +
              (lt != null ? `。前の周は${lapText(lt).text}` : "") +
              (g != null ? `。2位${name(b)}との差は${g}秒` : "") +
              (d != null && Math.abs(d) >= 0.2 ? `（1周前から${Math.abs(d)}秒${d < 0 ? "縮まった" : "広がった"}）` : ""),
            facts: { lapNo: lap, p2: 2, ...(lt != null ? lapText(lt).facts : {}), ...(g != null ? { g } : {}), ...(d != null ? { d: Math.abs(d) } : {}) },
          };
        }
      } else if (k === 2 && !neutral) {
        // いちばん近い 2 台（2〜20 位。3 周以内に伝えた組は除く）
        let best: { p: number; g: number } | null = null;
        for (let p = 2; p <= Math.min(order.length, 20); p++) {
          const key = `${order[p - 2]}-${order[p - 1]}`;
          const g = ivAt(order[p - 1], t);
          if (g == null || g > 2.5 || (usedPair.get(key) ?? -99) > lap - 3 || pittedNear(order[p - 1], t, 40, 40) || pittedNear(order[p - 2], t, 40, 40)) continue;
          if (!best || g < best.g) best = { p, g };
        }
        if (best) {
          const n = order[best.p - 1],
            a = order[best.p - 2];
          usedPair.set(`${a}-${n}`, lap);
          f = { drivers: [n, a], summary: `${best.p}位${name(n)}が、前の${best.p - 1}位${name(a)}の${best.g}秒後ろ`, facts: { pos: best.p, ahead: best.p - 1, g: best.g } };
        }
      } else if (k === 3) {
        const pitsSoFar = race.pits.filter((x) => x[0] > 0 && x[0] <= t && !inRed(x[0])).length;
        const c = order[2];
        const gl = neutral ? null : num(ix.gap.valueAt(c, t));
        f = {
          drivers: [c],
          summary:
            `残り${race.laps - lap}周` +
            (neutral ? `。${fl}が続く` : "") +
            (gl != null ? `。3位${name(c)}は先頭から${r1(gl)}秒` : `。3位は${name(c)}`) +
            (pitsSoFar ? `。ここまでのピットインは全部で${pitsSoFar}回` : ""),
          facts: { left: race.laps - lap, p3: 3, ...(gl != null ? { gl: r1(gl) } : {}), ...(pitsSoFar ? { pits: pitsSoFar } : {}) },
        };
      } else if (k === 6 && !neutral) {
        // 周回タイムの比べ：前との差が 3 秒以内の 2 台（2〜12 位から順番に）
        for (let tries = 0; tries < 11 && !f; tries++) {
          const p = 2 + ((lap * 3 + tries) % Math.min(11, order.length - 1));
          const n = order[p - 1],
            a = order[p - 2];
          const la = lastLap(n, t),
            lb = lastLap(a, t),
            g = ivAt(n, t);
          if (la == null || lb == null || g == null || g > 3 || pittedNear(n, t, 120, 40) || pittedNear(a, t, 120, 40)) continue;
          const d = r1(la - lb);
          if (Math.abs(d) < 0.1) continue;
          const A = lapText(la),
            B = lapText(lb);
          f = {
            drivers: [n, a],
            summary: `${p}位${name(n)}の前の周は${A.text}、前の${p - 1}位${name(a)}は${B.text}。${name(n)}のほうが${Math.abs(d)}秒${d < 0 ? "速い" : "遅い"}。差は${g}秒`,
            facts: { pos: p, ahead: p - 1, min: A.facts.min, sec: A.facts.sec, min2: B.facts.min, sec2: B.facts.sec, dd: Math.abs(d), g },
          };
        }
      } else if (k === 8 && !neutral && lap >= 5) {
        // 3 周での差の変化：2〜10 位を順番に。3 周前も同じ相手の後ろで、0.3 秒以上変わったもの
        const t3 = t - dur * 3;
        const order3 = running(t3);
        for (let tries = 0; tries < 9 && !f; tries++) {
          const p = 2 + ((trendRot++ * 4) % Math.min(9, order.length - 1));
          const n = order[p - 1],
            a = order[p - 2];
          if (order3.indexOf(a) !== order3.indexOf(n) - 1 || pittedNear(n, t, dur * 3 + 40, 40) || pittedNear(a, t, dur * 3 + 40, 40)) continue;
          if ([1, 2, 3].some((b) => flagAt(race, t - dur * b) !== "GREEN")) continue;
          const g0 = ivAt(n, t3),
            g1 = ivAt(n, t);
          if (g0 == null || g1 == null || Math.abs(g1 - g0) < 0.3) continue;
          f = {
            drivers: [n, a],
            summary: `${p}位${name(n)}と前の${name(a)}の差は、3周前の${g0}秒から${g1}秒に${g1 < g0 ? "縮まった" : "広がった"}`,
            facts: { pos: p, laps3: 3, g0, g1, dd: r1(Math.abs(g1 - g0)) },
          };
        }
      } else if (k === 5 && lap % 3 === 0) {
        const wx = [...race.weather].reverse().find((x) => x[0] <= t);
        if (wx && wx[2] != null && wx[3] != null)
          f = { drivers: [], summary: `気温${Math.round(wx[2])}度、路面温度${Math.round(wx[3])}度${wx[1] ? "。雨が降っている" : ""}`, facts: { air: Math.round(wx[2]), track: Math.round(wx[3]) } };
      }
      f ??= focus(t, lap, order, neutral);
      if (f) add({ t, lap, kind: "color", priority: 0, ...f });
    }
  }
  // まだ 20 秒以上あいているところ（赤旗のあとの再開の周など、周の区切りで作れなかったところ）は、12 秒ごとにドライバー 1 人の順位で埋める
  {
    const ts = out.map((e) => e.t).filter((t) => t >= lap2 && t <= cheqT).sort((a, b) => a - b);
    for (let k = 1; k < ts.length; k++) {
      for (let t = ts[k - 1] + 12; t < ts[k] - 8; t += 12) {
        if (stopped(t)) continue;
        const order = running(t);
        if (order.length < 3) continue;
        const f = focus(t, leaderLap(ix, t), order, flagAt(race, t) !== "GREEN");
        if (f) add({ t: Math.round(t * 10) / 10, kind: "color", priority: 0, ...f });
      }
    }
  }
  // 赤旗の中断中：50 秒ごとに、中断の長さ・中断したときの順位・天気・ドライバー 1 人の順位
  for (const [a, b0] of redWindows) {
    const b = b0 - 120;
    const order = running(a + 5);
    let k = 0;
    for (let t = a + 30; t < b - 15; t += 25, k++) {
      if (nearBusy(t)) continue;
      const lap = Math.max(1, leaderLap(ix, a));
      const m = Math.floor((t - a) / 60);
      let f: { drivers: number[]; summary: string; facts: Record<string, number> } | null = null;
      if (k % 4 === 0) f = { drivers: order.slice(0, 3), summary: `赤旗で中断中${m ? `、${m}分が経った` : ""}。並びは先頭${name(order[0])}、2番手${name(order[1])}、3番手${name(order[2])}`, facts: { m, p1: 1, p2: 2, p3: 3 } };
      else if (k % 4 === 2) {
        const wx = [...race.weather].reverse().find((x) => x[0] <= t);
        if (wx && wx[2] != null && wx[3] != null) f = { drivers: [], summary: `中断中。気温${Math.round(wx[2])}度、路面温度${Math.round(wx[3])}度${wx[1] ? "。雨が降っている" : ""}`, facts: { air: Math.round(wx[2]), track: Math.round(wx[3]) } };
      }
      f ??= focus(t, lap, running(t), true); // 中断中に失格になった車を外すため、その時刻の並びで
      if (f) add({ t, lap, kind: "color", priority: 0, ...f });
    }
  }

  // 抜いた出来事に、盛り上がる事実を足す：前に接戦・追い上げとして伝えた相手か、スタートから大きく上がってきたか
  for (const e of out) {
    if (e.kind !== "overtake" && e.kind !== "lead") continue;
    if (e.summary.includes("後退")) continue; // ピットなどでの首位交代
    const [x, y] = e.drivers;
    const prev = out.filter((b) => (b.kind === "battle" || b.kind === "chase") && b.drivers[0] === x && b.drivers[1] === y && b.t < e.t && b.lap >= e.lap - 10).sort((a, b) => a.t - b.t).pop();
    if (prev) {
      e.summary += `。${prev.lap}周目から${prev.kind === "battle" ? "1秒以内で" : ""}追っていた相手`;
      e.facts.sinceLap = prev.lap;
      if (prev.kind === "battle") e.facts.within = 1;
    }
    const g = slotOf(x);
    if (g > 0 && e.facts.pos != null && g - e.facts.pos >= 5) {
      e.summary += `。スタートは${g}番手`;
      e.facts.grid = g;
    }
  }

  // SC・VSC・赤旗の直前（2 分以内）にレースを終えた車があれば、説明に足す（原因とは言い切らない）
  for (const e of out)
    if (e.kind === "sc" || e.kind === "vsc" || e.kind === "red") {
      const r = out.filter((x) => x.kind === "retire" && x.t <= e.t + 10 && x.t >= e.t - 120);
      if (r.length) {
        e.summary += `。その直前に${r.map((x) => name(x.drivers[0])).join("・")}がレースを終えている`;
        e.drivers = [...new Set([...e.drivers, ...r.flatMap((x) => x.drivers)])];
      }
    }
  out.sort((a, b) => a.t - b.t);
  out.forEach((e, k) => (e.id = `e${k + 1}`));
  return out;
}

/** 実況の照合に使う、出来事に共通の数字（周） */
export function lapFacts(race: Race, ix: RaceIndex, e: RaceEvent): number[] {
  return [e.lap, race.laps, race.laps - e.lap, ...e.drivers.map((n) => lapOf(ix, n, e.t))];
}
