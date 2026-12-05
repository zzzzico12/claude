// AIS（船の自動識別装置）の数字を、ことばに直す表
// 船の種類（shipType）・航行の状態（navStat）は ITU-R M.1371 の決まり。船の国（旗国）は MMSI の頭3桁（MID）

/** 画面の色分けに使う、船の種類のまとまり */
export type Category = "passenger" | "cargo" | "tanker" | "tug" | "fast" | "fishing" | "leisure" | "official" | "other";

export const CATEGORY: Record<Category, { ja: string; color: string }> = {
  passenger: { ja: "客船・フェリー", color: "#2f7de1" },
  cargo: { ja: "貨物船", color: "#2e9c62" },
  tanker: { ja: "タンカー", color: "#d1495b" },
  tug: { ja: "タグボート・水先案内", color: "#e09a1b" },
  fast: { ja: "高速船", color: "#8b5cf6" },
  fishing: { ja: "漁船", color: "#0fa3a3" },
  leisure: { ja: "ヨット・遊覧", color: "#c05fa8" },
  official: { ja: "軍・救助・公用", color: "#6b7280" },
  other: { ja: "その他・不明", color: "#9ca3af" },
};

export function category(t: number | null | undefined): Category {
  if (t == null) return "other";
  if (t >= 60 && t <= 69) return "passenger";
  if (t >= 70 && t <= 79) return "cargo";
  if (t >= 80 && t <= 89) return "tanker";
  if (t >= 40 && t <= 49) return "fast";
  if ([31, 32, 50, 52, 53].includes(t)) return "tug";
  if (t === 30) return "fishing";
  if (t === 36 || t === 37) return "leisure";
  if ([35, 51, 55, 58, 59].includes(t)) return "official";
  return "other";
}

/** 船の種類のくわしい名前 */
export function typeName(t: number | null | undefined): string {
  if (t == null || t === 0) return "不明";
  const exact: Record<number, string> = {
    30: "漁船",
    31: "えい航船",
    32: "えい航船（大きいもの）",
    33: "しゅんせつ船",
    34: "潜水作業船",
    35: "軍の船",
    36: "帆船・ヨット",
    37: "プレジャーボート",
    50: "水先案内船",
    51: "捜索救難船",
    52: "タグボート",
    53: "港の連絡船",
    54: "油回収船",
    55: "警備船",
    58: "医療船",
    59: "公用船",
  };
  if (exact[t]) return exact[t];
  const tens: Record<number, string> = { 2: "地面効果翼機", 4: "高速船", 6: "客船・フェリー", 7: "貨物船", 8: "タンカー", 9: "その他の船" };
  const base = tens[Math.floor(t / 10)] ?? "その他の船";
  // 2〜4桁目：危険物の区分（X1〜X4）
  const hz = t % 10;
  return hz >= 1 && hz <= 4 && t >= 20 ? `${base}（危険物 ${"ABCD"[hz - 1]} 類）` : base;
}

/** 航行の状態 */
export function navStatus(n: number | null | undefined): { ja: string; moving: boolean | null } {
  const t: Record<number, [string, boolean | null]> = {
    0: ["機関で航行中", true],
    1: ["錨泊中", false],
    2: ["操縦できない", null],
    3: ["操縦が制限されている", null],
    4: ["喫水の制約あり", true],
    5: ["係留中（岸壁）", false],
    6: ["座礁", false],
    7: ["漁をしている", null],
    8: ["帆走中", true],
    14: ["救難信号", null],
  };
  const v = n == null ? undefined : t[n];
  return v ? { ja: v[0], moving: v[1] } : { ja: "不明", moving: null };
}

// MMSI の頭3桁（MID）→ 国（ISO 3166 の2文字）。バルト海でよく見る国と、便宜置籍の国
const MID: Record<string, string> = {
  "230": "FI", "265": "SE", "266": "SE", "276": "EE", "273": "RU", "211": "DE", "218": "DE", "219": "DK", "220": "DK",
  "257": "NO", "258": "NO", "259": "NO", "244": "NL", "245": "NL", "246": "NL", "275": "LV", "277": "LT", "261": "PL",
  "209": "CY", "210": "CY", "212": "CY", "215": "MT", "229": "MT", "248": "MT", "249": "MT", "256": "MT", "236": "GI",
  "232": "GB", "233": "GB", "234": "GB", "235": "GB", "255": "PT", "263": "PT", "224": "ES", "225": "ES", "226": "FR", "227": "FR", "228": "FR",
  "247": "IT", "237": "GR", "239": "GR", "240": "GR", "241": "GR", "205": "BE", "250": "IE", "251": "IS", "231": "FO",
  "304": "AG", "305": "AG", "308": "BS", "309": "BS", "311": "BS", "314": "BB", "636": "LR", "637": "LR", "538": "MH",
  "351": "PA", "352": "PA", "353": "PA", "354": "PA", "355": "PA", "356": "PA", "357": "PA", "370": "PA", "371": "PA", "372": "PA", "373": "PA",
  "563": "SG", "564": "SG", "565": "SG", "566": "SG", "477": "HK", "412": "CN", "413": "CN", "414": "CN", "431": "JP", "432": "JP",
  "440": "KR", "441": "KR", "366": "US", "367": "US", "368": "US", "369": "US", "316": "CA", "271": "TR", "272": "UA", "620": "KM",
  "341": "KN", "375": "VC", "376": "VC", "377": "VC", "312": "BZ", "667": "SL", "511": "PW", "572": "TV", "577": "VU", "671": "TG",
};
export function flagOf(mmsi: number): string | null {
  return MID[String(mmsi).slice(0, 3)] ?? null;
}

const regionJa = (() => {
  try {
    return new Intl.DisplayNames(["ja"], { type: "region" });
  } catch {
    return null;
  }
})();
/** 国の日本語の名前 */
export function countryJa(code: string | null | undefined): string | null {
  if (!code) return null;
  try {
    return regionJa?.of(code) ?? code;
  } catch {
    return code;
  }
}

/**
 * 船が送ってくる「着く予定」（ETA）。月・日・時・分を1つの数にまとめたもの（UTC）
 * ビット：月 19-16、日 15-11、時 10-6、分 5-0。月 0・日 0・時 24・分 60 は「分からない」
 * 年は送られてこないので、今から見て近い年にする（半年以上前なら来年）
 */
export function decodeEta(eta: number | null | undefined, now = Date.now()): number | null {
  if (eta == null) return null;
  const month = (eta >> 16) & 0xf,
    day = (eta >> 11) & 0x1f,
    hour = (eta >> 6) & 0x1f,
    minute = eta & 0x3f;
  if (!month || !day || month > 12 || hour > 23 || minute > 59) return null;
  const y = new Date(now).getUTCFullYear();
  let t = Date.UTC(y, month - 1, day, hour, minute);
  if (t < now - 182 * 86400_000) t = Date.UTC(y + 1, month - 1, day, hour, minute);
  else if (t > now + 182 * 86400_000) t = Date.UTC(y - 1, month - 1, day, hour, minute);
  return t;
}
