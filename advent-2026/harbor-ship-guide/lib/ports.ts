// 港の表（lib/ports.gen.json、pnpm data で作る）と、船が送ってくる行き先の文字を港のコードに直す処理
// 行き先は船の乗組員が手で入れる文字なので、書き方がばらばら：「RU ULU」「RUULU」「UST LUGA」「UST-LUGA」「FIHEL>EETLL」「HELSINKI」
// 港ではないもの（「FOR ORDERS」「FAIRWAY WORKS」「SAR」など）は「業務」として分ける
import { readFileSync } from "node:fs";

/** [英語名, 日本語名, 緯度, 経度] */
export type PortRow = [string, string | null, number | null, number | null];
export type Ports = Record<string, PortRow>;

let cache: Ports | null = null;
export function ports(): Ports {
  cache ??= JSON.parse(readFileSync(new URL("./ports.gen.json", import.meta.url), "utf8")) as Ports;
  return cache;
}

/** 文字をくらべやすくする：大文字・アクセント記号を外す・英字と数字だけ */
export const squash = (s: string) =>
  s
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");

// 名前の別の書き方（船がよく使うもの）。英語名の表で引けないものだけ
const ALIASES: Record<string, string[]> = {
  STPETERSBURG: ["RULED"],
  SPETERSBURG: ["RULED"],
  SPB: ["RULED"],
  SANKTPETERBURG: ["RULED"],
  PETERSBURG: ["RULED"],
  BIGPORTSTPETERSBURG: ["RULED"],
  USTLUGA: ["RUULU"],
  HELSINGFORS: ["FIHEL"],
  ABO: ["FITKU"],
  HAMINAKOTKA: ["FIKTK", "FIHMN"],
  MUUGA: ["EEMUG"],
  PALDISKI: ["EEPLA"],
  TALLINNMUUGA: ["EEMUG"],
  VUOSAARI: ["FIHEL"],
  HELSINKIVUOSAARI: ["FIHEL"],
  STOCKHOLMKAPELLSKAR: ["SEKPS"],
  MARIEHAMN: ["FIMHQ"],
  MAARIANHAMINA: ["FIMHQ"],
  ROTTERDAM: ["NLRTM"],
  SANKTPETERSBURG: ["RULED"],
  SPETERBURG: ["RULED"],
  PORTSPB: ["RULED"],
  BPSPB: ["RULED"],
  LED: ["RULED"],
  ULU: ["RUULU"],
  EEMUU: ["EEMUG"],
  PRIMOSK: ["RUPRI"],
  VIBORG: ["RUVYG"],
  KALININGRAD: ["RUKGD"],
  TLL: ["EETLL"],
  HEL: ["FIHEL"],
  ANTWERP: ["BEANR"],
  ANTWERPEN: ["BEANR"],
};

// 港ではない行き先（業務・未定）
const WORK = /^(FORORDERS?|ORDERS|SAR|SEARCHANDRESCUE|FAIRWAY|HARBOU?RASSIST|ASSIST|SURVEY|PATROL|ICEBREAK|TOWING|TUGASSIST|PILOT|TRAINING|FISHING|DREDG|OFFSHORE|WORK|SERVICE|SEATRIAL|BUNKER|ANCHOR|WAITING|SWEDISHSAR|FINNISHSAR|MILITARY|NAVY|COASTGUARD|BORDERGUARD|RESEARCH|CABLE|PLEASURE|SAILING|LOCAL|INSPECTION|ICEBREAKING|HARBOURWORK)/;
// どこに入っていても業務とみなすことば（タグボートの作業、定期便、係留中、売りに出ている など）
const WORK_ANY = /TUG|TOWAGE|LINJE|MOORED|FORSALE|CABLE|CABLS|PILOT|BUOY|ICEBREAK|ESCORT/;
const EMPTY = /^(|UNKNOWN|NONE|NA|NIL|TBA|TBN|NOTAVAILABLE|0+|X+)$/;

// 同じ名前の港がいくつかあるとき、近い国を先に
const NEAR = ["FI", "EE", "SE", "RU", "AX", "DE", "LV", "LT", "PL", "DK", "NO", "NL", "BE", "GB", "FR", "ES"];
const nearRank = (code: string) => {
  const i = NEAR.indexOf(code.slice(0, 2));
  return i < 0 ? 99 : i;
};

let index: Map<string, string[]> | null = null;
/**
 * 名前 → 港のコード。同じ名前がいくつかあるときの順番：
 * 1. 名前の本体で一致（「Stockholm」）を、括弧の中・別名（「Saxarfjärden (Stockholm)」）より先に
 * 2. 数字のないふつうのコード（SESTO）を、数字のついた地点（SE121：沖の水先案内の場所など）より先に
 * 3. 近い国（フィンランド・エストニア・スウェーデン・ロシア…）を先に
 */
function nameIndex(): Map<string, string[]> {
  if (index) return index;
  const scored = new Map<string, Map<string, number>>();
  const add = (k: string, code: string, prio: number) => {
    if (k.length < 3) return;
    const m = scored.get(k) ?? new Map<string, number>();
    const score = prio * 1000 + (/\d/.test(code.slice(2)) ? 500 : 0) + nearRank(code);
    if (!m.has(code) || m.get(code)! > score) m.set(code, score);
    scored.set(k, m);
  };
  for (const [code, [name]] of Object.entries(ports())) {
    // 「Helsinki (Helsingfors)」「Kemi/Tornio (Kemi/Tornea)」「Saint Petersburg (ex Leningrad)」
    const main = name.replace(/\(.*?\)/g, "");
    add(squash(main), code, 0);
    add(squash(name), code, 0);
    for (const part of main.split("/")) add(squash(part), code, 1);
    for (const m of name.matchAll(/\((?:ex\s+)?(.*?)\)/gi)) for (const part of m[1].split("/")) add(squash(part), code, 2);
  }
  index = new Map([...scored].map(([k, m]) => [k, [...m].sort((x, y) => x[1] - y[1]).map(([c]) => c)]));
  for (const [k, codes] of Object.entries(ALIASES)) index.set(k, codes);
  return index;
}

export type Resolved =
  /** route：「EEVAN<>FIHEL」「SESTO-FILAN-FITKU」のように航路（港がいくつか）が書いてあるもの。code は最後の港、route は書いてある順の港 */
  | { kind: "port"; code: string; codes: string[]; how: "code" | "name" | "route"; route?: string[] }
  | { kind: "work" | "empty" | "unknown"; code: null; codes: [] };

/** 1つの区切り（「FIHEL」「UST LUGA」など）を港のコードに */
function one(part: string): { codes: string[]; how: "code" | "name" } | null {
  const p = ports();
  const sq = squash(part);
  if (!sq) return null;
  // 港のコード（「FIHEL」「FI HEL」「FI-HEL」）
  if (sq.length === 5 && p[sq]) return { codes: [sq], how: "code" };
  // 名前
  const byName = nameIndex().get(sq);
  if (byName) return { codes: byName, how: "name" };
  // 「HELSINKI ANCH」「KOTKA MUSSALO」のように後ろに何か付いているもの：前から語を減らして探す
  const words = part
    .toUpperCase()
    .split(/[^A-Z0-9À-ɏ]+/)
    .filter(Boolean);
  for (let n = words.length - 1; n >= 1; n--) {
    const k = squash(words.slice(0, n).join(""));
    if (k.length >= 4 && nameIndex().has(k)) return { codes: nameIndex().get(k)!, how: "name" };
    if (k.length === 5 && p[k]) return { codes: [k], how: "code" };
  }
  return null;
}

/** 船が送ってくる行き先の文字を、港のコードに直す */
export function resolveDestination(raw: string | null | undefined): Resolved {
  const text = (raw ?? "").trim();
  const sq = squash(text);
  if (EMPTY.test(sq)) return { kind: "empty", code: null, codes: [] };
  // 「BALTIC FOR ORDERS」「GOF FOR ORDER」：行き先の指示待ち
  if (/FORORDER|TOORDER/.test(sq) && !/^PORT/.test(sq)) return { kind: "work", code: null, codes: [] };
  const r = resolveInner(text);
  // XZ…（海域などの仮のコード）は港ではない
  if (r.kind === "port" && r.code.startsWith("XZ")) return { kind: "work", code: null, codes: [] };
  return r;
}

function resolveInner(text: string): Resolved {
  const sq = squash(text);
  const up = text.toUpperCase();
  // 航路・矢印：「EEVAN<>FIHEL」「SKAGEN>FIPOR」「SE STO<->FI MHQ」「SESTO-FILAN-FITKU」「HELSINKI/TALLINN」
  // 区切りで分けて、それぞれを港に直す。行き先は最後の港。全体を先に引くと「SKAGEN>FIPOR」の前のほうを読んでしまう
  const SEP = /\s*(?:<->|<=>|<>|><|=>|->|>>|<<|>|<|\/|\||\s-\s|\bTO\b|\bVIA\b|-(?=\s?[A-Z]{2}\s?[A-Z0-9]{3}\b))\s*/i;
  if (SEP.test(up)) {
    const parts = up.split(new RegExp(SEP.source, "gi")).filter((x) => x && x.trim());
    const route: string[] = [];
    for (const part of parts) {
      const r = one(part);
      if (r && route[route.length - 1] !== r.codes[0]) route.push(r.codes[0]);
    }
    if (route.length) return { kind: "port", code: route[route.length - 1], codes: [route[route.length - 1]], how: route.length > 1 ? "route" : "code", route: route.length > 1 ? route : undefined };
  }
  // 「HELSINKI-TALLINN」：名前どうしを「-」でつないだもの（両側とも港に直せるときだけ。「UST-LUGA」は片側が港でない）
  const hy = up.split("-").map((x) => x.trim()).filter(Boolean);
  if (hy.length >= 2) {
    const rs = hy.map((x) => one(x));
    if (rs.every((r) => r && r.how === "name")) {
      const route = rs.map((r) => r!.codes[0]);
      return { kind: "port", code: route[route.length - 1], codes: [route[route.length - 1]], how: "route", route };
    }
  }
  // 「BALTIMORE US」「DE TRAVEMUNDE」「ALGECIRAS ES」：前か後ろの2文字の国コードで絞る
  const m = up.match(/^([A-Z]{2})\s+(.{3,})$|^(.{3,}?)\s+([A-Z]{2})$/);
  if (m) {
    const cc = m[1] ?? m[4],
      rest = m[2] ?? m[3];
    const r = one(rest);
    const hit = r?.codes.filter((c) => c.startsWith(cc));
    if (hit?.length) return { kind: "port", code: hit[0], codes: hit, how: r!.how };
  }
  // 「RUPRIMORSK」：国コードと名前がくっついたもの
  if (/^[A-Z]{2}[A-Z]{4,}$/.test(sq)) {
    const r = nameIndex().get(sq.slice(2))?.filter((c) => c.startsWith(sq.slice(0, 2)));
    if (r?.length) return { kind: "port", code: r[0], codes: r, how: "name" };
  }
  // 全体で引けるか（「UST-LUGA」の「-」は区切りではない）
  const whole = one(text);
  if (whole) return { kind: "port", code: whole.codes[0], codes: whole.codes, how: whole.how };
  // コードがいくつか並んでいるもの（「FIHEL EETLL」）
  const codes = [...new Set(up.match(/\b[A-Z]{2}\s?[A-Z0-9]{3}\b/g)?.map(squash).filter((c) => ports()[c]) ?? [])];
  if (codes.length) return { kind: "port", code: codes[codes.length - 1], codes: [codes[codes.length - 1]], how: codes.length > 1 ? "route" : "code", route: codes.length > 1 ? codes : undefined };
  if (WORK.test(sq) || WORK_ANY.test(sq)) return { kind: "work", code: null, codes: [] };
  return { kind: "unknown", code: null, codes: [] };
}

/** 英語名から括弧を外す（「Helsinki (Helsingfors)」→「Helsinki」） */
export const displayName = (name: string) => name.replace(/\s*\(.*?\)\s*/g, " ").trim();

/** 港の名前（日本語があれば日本語） */
export function portName(code: string | null | undefined): string | null {
  if (!code) return null;
  const r = ports()[code];
  return r ? (r[1] ?? displayName(r[0])) : code;
}

/** 港の名前・コードの書き方（「タリン」「Tallinn」「EETLL」）を、港のコードの集まりに（質問で探すとき） */
export function findPorts(x: string): string[] {
  const p = ports();
  const sq = squash(x);
  if (sq.length === 5 && p[sq]) return [sq];
  const byName = nameIndex().get(sq);
  if (byName) return byName.slice(0, 3);
  // 日本語の名前
  const hits = Object.entries(p)
    .filter(([, r]) => r[1] && (r[1] === x.trim() || r[1].replace(/港$/, "") === x.trim().replace(/港$/, "")))
    .map(([c]) => c)
    .sort((a, b) => nearRank(a) - nearRank(b));
  return hits.slice(0, 3);
}
