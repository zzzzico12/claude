// 位置・船の情報・入港の届け出を、1隻ずつの「船」にまとめる
// どこから来てどこへ行くか：
//   入港の届け出（公式）があればそれを使う。港にいる（着いて、まだ出ていない）→ 前の港・今の港・次の港。向かっている → 前の港・行き先の港
//   なければ、船が送っている行き先（手入力の文字）を港のコードに直したもの（lib/ports.ts）
import { category, decodeEta, flagOf, type Category } from "./ais.js";
import { distanceKm } from "./geo.js";
import { locations, portCalls, vessels, type RawPortCall } from "./digitraffic.js";
import { portName, ports, resolveDestination, type Resolved } from "./ports.js";

export interface PortCall {
  id: number;
  /** "in"：港にいる（着いた・まだ出ていない）、"to"：向かっている、"left"：出たところ（24時間以内） */
  state: "in" | "to" | "left";
  port: string;
  prev: string | null;
  next: string | null;
  /** 着く予定・出る予定・着いた・出た（ミリ秒、UTC） */
  eta: number | null;
  etd: number | null;
  ata: number | null;
  atd: number | null;
  berth: string | null;
  agent: string | null;
}

export interface Ship {
  mmsi: number;
  name: string;
  lat: number;
  lon: number;
  /** 速さ（ノット） */
  sog: number;
  /** 進む向き（度） */
  cog: number;
  /** 船首の向き（度。分からなければ null） */
  heading: number | null;
  nav: number;
  /** 位置の時刻（ミリ秒） */
  t: number;
  type: number | null;
  cat: Category;
  lengthM: number | null;
  widthM: number | null;
  draughtM: number | null;
  flag: string | null;
  imo: number | null;
  callSign: string | null;
  /** 船が送っている行き先（そのままの文字）と、港のコードに直したもの */
  destRaw: string | null;
  dest: Resolved["kind"];
  destCode: string | null;
  /** 行き先の欄に航路が書いてあるとき（「EEVAN<>FIHEL」）、書いてある順の港 */
  destRoute: string[] | null;
  /** 船が送っている着く予定（ミリ秒） */
  aisEta: number | null;
  call: PortCall | null;
  /** 画面に出す「どこから」「どこへ」（港のコード）と、その出どころ */
  from: string | null;
  to: string | null;
  routeSource: "portcall" | "ais" | null;
}

const ms = (s: string | null | undefined) => (s ? Date.parse(s) : null);

/**
 * 1隻の入港の届け出から、今いちばん関係のあるもの
 * 届け出には「着いた」だけあって「出た」がないまま残っているものがある（マリエハムンなど）。
 * 「港にいる」とするのは、船の今の位置がその港から 30 km 以内のときだけ（港の位置が分からないときは信じる）
 */
export function pickCall(calls: RawPortCall[], now = Date.now(), pos?: { lat: number; lon: number }): PortCall | null {
  const near = (code: string) => {
    const r = ports()[code];
    if (!pos || r?.[2] == null || r[3] == null) return true;
    return distanceKm(pos.lat, pos.lon, r[2], r[3]) < 30;
  };
  const conv = (c: RawPortCall, state: PortCall["state"]): PortCall => {
    const d = c.portAreaDetails[0] ?? ({} as RawPortCall["portAreaDetails"][0]);
    const agent = c.agentInfo?.find((a) => a.name?.trim())?.name.trim() ?? null;
    return { id: c.portCallId, state, port: c.portToVisit, prev: c.prevPort || null, next: c.nextPort || null, eta: ms(d.eta), etd: ms(d.etd), ata: ms(d.ata), atd: ms(d.atd), berth: d.berthName || d.portAreaName || null, agent };
  };
  const det = (c: RawPortCall) => c.portAreaDetails[0] ?? ({} as RawPortCall["portAreaDetails"][0]);
  // 港にいる：着いて、まだ出ていない（いちばん新しく着いたもの）
  const inPort = calls.filter((c) => det(c).ata && !det(c).atd && near(c.portToVisit) && now - ms(det(c).ata)! < 7 * 86400_000).sort((a, b) => ms(det(b).ata)! - ms(det(a).ata)!);
  if (inPort[0]) return conv(inPort[0], "in");
  // 向かっている：まだ着いていない、着く予定が6時間前より後（いちばん近いもの）
  const coming = calls.filter((c) => !det(c).ata && ms(det(c).eta) != null && ms(det(c).eta)! > now - 6 * 3600_000).sort((a, b) => ms(det(a).eta)! - ms(det(b).eta)!);
  if (coming[0]) return conv(coming[0], "to");
  // 出たところ：24時間以内に出た
  const left = calls.filter((c) => det(c).atd && now - ms(det(c).atd)! < 24 * 3600_000).sort((a, b) => ms(det(b).atd)! - ms(det(a).atd)!);
  if (left[0]) return conv(left[0], "left");
  return null;
}

/** どこから・どこへ */
export function route(call: PortCall | null, destCode: string | null): Pick<Ship, "from" | "to" | "routeSource"> {
  if (call?.state === "in") return { from: call.prev, to: call.next ?? destCode, routeSource: "portcall" };
  if (call?.state === "to") return { from: call.prev, to: call.port, routeSource: "portcall" };
  if (call?.state === "left") return { from: call.port, to: call.next ?? destCode, routeSource: "portcall" };
  if (destCode) return { from: null, to: destCode, routeSource: "ais" };
  return { from: null, to: null, routeSource: null };
}

/** 位置が maxAgeMin 分より古い船は入れない */
export async function allShips(maxAgeMin = 120): Promise<{ ships: Ship[]; time: number }> {
  const [locs, ves, calls] = await Promise.all([locations(), vessels(), portCalls().catch(() => [] as RawPortCall[])]);
  const now = Date.now();
  const byMmsi = new Map<number, RawPortCall[]>();
  for (const c of calls) {
    if (!c.mmsi) continue;
    const list = byMmsi.get(c.mmsi) ?? [];
    list.push(c);
    byMmsi.set(c.mmsi, list);
  }
  const ships: Ship[] = [];
  for (const l of locs) {
    if (now - l.t > maxAgeMin * 60_000) continue;
    const v = ves.get(l.mmsi);
    const name = v?.name?.trim() || byMmsi.get(l.mmsi)?.[0]?.vesselName || `MMSI ${l.mmsi}`;
    const len = v && v.referencePointA + v.referencePointB > 0 ? v.referencePointA + v.referencePointB : null;
    const wid = v && v.referencePointC + v.referencePointD > 0 ? v.referencePointC + v.referencePointD : null;
    const dest = resolveDestination(v?.destination);
    const call = pickCall(byMmsi.get(l.mmsi) ?? [], now, l);
    ships.push({
      mmsi: l.mmsi,
      name,
      lat: l.lat,
      lon: l.lon,
      sog: l.sog,
      cog: l.cog,
      heading: l.heading >= 0 && l.heading < 360 ? l.heading : null,
      nav: l.navStat,
      t: l.t,
      type: v?.shipType ?? null,
      cat: category(v?.shipType),
      lengthM: len,
      widthM: wid,
      draughtM: v?.draught ? v.draught / 10 : null,
      flag: flagOf(l.mmsi),
      imo: v?.imo || null,
      callSign: v?.callSign?.trim() || null,
      destRaw: v?.destination?.trim() || null,
      dest: dest.kind,
      destCode: dest.code,
      destRoute: dest.kind === "port" ? (dest.route ?? null) : null,
      aisEta: decodeEta(v?.eta, now),
      call,
      ...route(call, dest.code),
    });
  }
  return { ships, time: now };
}

/** 船の一覧に出てくる港の名前と位置（画面に送る分だけ） */
export function portsFor(ships: Ship[]): Record<string, { name: string; lat: number | null; lon: number | null }> {
  const out: Record<string, { name: string; lat: number | null; lon: number | null }> = {};
  for (const s of ships)
    for (const c of [s.from, s.to, s.destCode, s.call?.port, s.call?.prev, s.call?.next, ...(s.destRoute ?? [])]) {
      if (!c || out[c]) continue;
      const r = ports()[c];
      out[c] = { name: portName(c) ?? c, lat: r?.[2] ?? null, lon: r?.[3] ?? null };
    }
  return out;
}
