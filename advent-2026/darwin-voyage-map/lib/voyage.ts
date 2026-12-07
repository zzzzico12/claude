// 抜き出した場所を、日付の順の航路と寄港地にする（コードで決める。AI は使わない）
import { dayNumber, findDates, type Ymd } from "./dates.js";

export interface Point {
  pid: string;
  chapter: number;
  /** 段落の順（章の中） */
  order: number;
  name: string;
  modern: string;
  country: string;
  kind: string;
  lat: number;
  lon: number;
  y: number | null;
  m: number | null;
  d: number;
  /** text＝段落に年月が書いてある／context＝前後から推定／filled＝同じ章の前後の場所から引き継いだ */
  basis: "text" | "context" | "unknown" | "filled";
  dateText: string;
}

export function distKm(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const r = Math.PI / 180;
  const h = Math.sin(((b.lat - a.lat) * r) / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(((b.lon - a.lon) * r) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

/** 年月のない場所に、同じ章の前（なければ後ろ）の場所の年月を付ける */
export function fillDates(points: Point[]): Point[] {
  const byCh = new Map<number, Point[]>();
  for (const p of points) byCh.set(p.chapter, [...(byCh.get(p.chapter) ?? []), p]);
  for (const list of byCh.values()) {
    list.sort((a, b) => a.order - b.order);
    for (let i = 0; i < list.length; i++) {
      const p = list[i];
      if (p.y && p.m) continue;
      const prev = list.slice(0, i).reverse().find((q) => q.y && q.m);
      const next = list.slice(i + 1).find((q) => q.y && q.m);
      const src = prev ?? next;
      if (src) {
        p.y = src.y;
        p.m = src.m;
        p.d = 0;
        p.basis = "filled";
      }
    }
  }
  return points;
}

// 日が分からないものは月の初めに（同じ月の中では本文の順になる）
const key = (p: Point) => dayNumber({ y: p.y!, m: p.m!, d: p.d || 1 });

/** 日付の順（同じ日なら本文の順） */
export function sortByDate(points: Point[]): Point[] {
  return points
    .filter((p) => p.y && p.m)
    .sort((a, b) => {
      const ma = a.y! * 12 + a.m!,
        mb = b.y! * 12 + b.m!;
      if (ma !== mb) return ma - mb;
      // 同じ月：どちらにも日があれば日の順、片方でも日がなければ本文の順
      if (a.d && b.d && a.d !== b.d) return a.d - b.d;
      return a.chapter - b.chapter || a.order - b.order;
    });
}

/** 「とげ」を外す：日付の順で前と後ろの場所どうしは近い（km の半分以内）のに、その場所だけが前後どちらからも km 以上離れていたら、
 *  位置か日付のまちがいとみる。大洋を渡る区間（前後どうしも遠い）は外さない。外したら前後をつなぎ直して、もう一度見る */
export function dropOutliers(points: Point[], km = 1000): { kept: Point[]; dropped: Point[] } {
  let kept = [...points];
  const dropped: Point[] = [];
  for (let changed = true; changed; ) {
    changed = false;
    for (let i = 1; i < kept.length - 1; i++) {
      const [p, c, n] = [kept[i - 1], kept[i], kept[i + 1]];
      if (distKm(p, c) > km && distKm(c, n) > km && distKm(p, n) < km / 2) {
        dropped.push(c);
        kept = kept.filter((x) => x !== c);
        changed = true;
        break;
      }
    }
  }
  return { kept, dropped };
}

export interface Stop {
  id: number;
  lat: number;
  lon: number;
  /** 寄港地の名前（今の名前） */
  name: string;
  /** 本文の書き方 */
  asWritten: string;
  country: string;
  from: Ymd;
  to: Ymd;
  points: Point[];
  pids: string[];
}

/** 日付の順にたどり、前の寄港地の最初の場所から 150 km 以内・2 か月以内ならまとめる */
export function toStops(points: Point[], km = 150): Stop[] {
  const stops: Stop[] = [];
  for (const p of points) {
    const cur = stops.at(-1);
    if (cur && distKm(cur, p) <= km && key(p) - dayNumber(cur.to) <= 62) {
      cur.points.push(p);
      cur.to = { y: p.y!, m: p.m!, d: p.d };
      if (!cur.pids.includes(p.pid)) cur.pids.push(p.pid);
      continue;
    }
    stops.push({
      id: stops.length + 1,
      lat: p.lat,
      lon: p.lon,
      name: p.modern,
      asWritten: p.name,
      country: p.country,
      from: { y: p.y!, m: p.m!, d: p.d },
      to: { y: p.y!, m: p.m!, d: p.d },
      points: [p],
      pids: [p.pid],
    });
  }
  // 寄港地の名前：港・町を優先、最初に出てきたもの
  for (const s of stops) {
    // まとまりの中でいちばん多く出てくる名前（港・町・島を優先）
    const count = new Map<string, number>();
    for (const q of s.points) count.set(q.modern, (count.get(q.modern) ?? 0) + 1);
    const rank = (q: Point) => (["port", "town"].includes(q.kind) ? 2 : q.kind === "island" || q.kind === "archipelago" ? 1 : 0);
    const main = [...s.points].sort((a, b) => rank(b) - rank(a) || count.get(b.modern)! - count.get(a.modern)!)[0];
    s.name = main.modern;
    s.asWritten = main.name;
    s.country = main.country;
    s.lat = main.lat;
    s.lon = main.lon;
  }
  return stops;
}

/** 日付の文字（「16th of January, 1832」）から日を取る（月が合うときだけ） */
export function dayFrom(dateText: string, month: number | null): number {
  const d = findDates(dateText)[0];
  return d && d.m === month ? d.d : 0;
}
