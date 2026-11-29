// NASA DSN Now（https://eyes.nasa.gov/dsn/data/dsn.xml）：深宇宙通信網のアンテナが、今どの探査機とやりとりしているか
// 局（station）のあとに、その局のアンテナ（dish）が並ぶ。アンテナの中に、受信（downSignal）・送信（upSignal）・相手（target）
import { CRAFT, UA } from "./craft.js";

export const DSN_URL = "https://eyes.nasa.gov/dsn/data/dsn.xml";
/** 直径 70m のアンテナ（ほかは 34m） */
const BIG = new Set(["DSS14", "DSS43", "DSS63"]);
const STATION: Record<string, { ja: string; en: string }> = {
  gdscc: { ja: "ゴールドストーン（アメリカ）", en: "Goldstone (USA)" },
  mdscc: { ja: "マドリード（スペイン）", en: "Madrid (Spain)" },
  cdscc: { ja: "キャンベラ（オーストラリア）", en: "Canberra (Australia)" },
};

export interface Link {
  craft: string;
  station: { ja: string; en: string };
  dish: string;
  diameterM: number;
  /** 受信している（探査機の声を聞いている） */
  receiving: boolean;
  /** 送信している（探査機に話しかけている） */
  sending: boolean;
  /** 受け取った電波の強さ（dBm）。ないときは null */
  powerDbm: number | null;
  /** データの速さ（bit/s） */
  dataRate: number | null;
  /** 電波の往復時間（秒）と距離（km）。DSN の値（有効数字3桁） */
  rtlt: number | null;
  rangeKm: number | null;
}

const attr = (tag: string, name: string) => tag.match(new RegExp(`${name}="([^"]*)"`))?.[1];

export function parseDsn(xml: string): { at: number; links: Link[] } {
  const at = Number(xml.match(/<timestamp>(\d+)<\/timestamp>/)?.[1] ?? Date.now());
  const links: Link[] = [];
  let station = { ja: "", en: "" };
  // 局とアンテナを、出てくる順に読む
  for (const m of xml.matchAll(/<station [^>]*\/>|<dish [^>]*>[\s\S]*?<\/dish>/g)) {
    const block = m[0];
    if (block.startsWith("<station")) {
      station = STATION[attr(block, "name") ?? ""] ?? { ja: attr(block, "friendlyName") ?? "", en: attr(block, "friendlyName") ?? "" };
      continue;
    }
    const dish = attr(block, "name") ?? "";
    for (const c of CRAFT) {
      const target = block.match(new RegExp(`<target name="${c.dsn}"[^>]*/>`))?.[0];
      const down = [...block.matchAll(new RegExp(`<downSignal [^>]*spacecraft="${c.dsn}"[^>]*/>`, "g"))].map((x) => x[0]).filter((x) => attr(x, "active") === "true");
      const up = [...block.matchAll(new RegExp(`<upSignal [^>]*spacecraft="${c.dsn}"[^>]*/>`, "g"))].map((x) => x[0]).filter((x) => attr(x, "active") === "true");
      if (!target && !down.length && !up.length) continue;
      const num = (v: string | undefined) => (v == null || v === "" || Number(v) <= -1e9 || Number(v) === -1 ? null : Number(v));
      const d = down[0];
      links.push({
        craft: c.key,
        station,
        dish: dish.replace("DSS", "DSS-"),
        diameterM: BIG.has(dish) ? 70 : 34,
        receiving: down.length > 0,
        sending: up.length > 0,
        powerDbm: d ? num(attr(d, "power")) : null,
        dataRate: d ? num(attr(d, "dataRate")) : null,
        rtlt: target ? num(attr(target, "rtlt")) : null,
        rangeKm: target ? num(attr(target, "downlegRange")) : null,
      });
    }
  }
  return { at, links };
}

export async function fetchDsn(): Promise<{ at: number; links: Link[] }> {
  const res = await fetch(DSN_URL, { headers: { "User-Agent": UA } });
  if (!res.ok) throw new Error(`DSN Now が HTTP ${res.status} を返しました`);
  return parseDsn(await res.text());
}
