// 近くの Wikipedia 記事（英語版の座標つき記事）と、Wikidata の「できた年・なくなった年」を集める
//
// - 英語版の geosearch（半径 r m、最大 n 件）→ 記事の冒頭と「History」などの節の本文（extracts）
// - Wikidata：P571（創設・建設）・P1619（開業）・P576（廃止・解体）・P5817（状態）・P31（種類）
// - 日本語版の題名（langlinks）があれば添える
// どれも 1 回の問い合わせでまとめて取り、サーバー側で 1 日キャッシュする（呼び出し側）
const UA = "advent-2026/old-map-walk (https://github.com/zzzzico12/claude)";

export interface Place {
  pageid: number;
  title: string;
  titleJa: string | null;
  lat: number;
  lon: number;
  /** 地図の中心からの距離（m） */
  dist: number;
  url: string;
  qid: string | null;
  /** 記事の冒頭（数段落） */
  extract: string;
  /** できた年（P571 創設・建設 / P1619 開業 のうち古いほう） */
  built: number | null;
  /** なくなった年（P576 廃止・解体） */
  gone: number | null;
  /** Wikidata の種類（P31）の英語名 */
  kinds: string[];
}

async function getJson<T>(url: string): Promise<T> {
  const r = await fetch(url, { headers: { "User-Agent": UA, "Api-User-Agent": UA } });
  if (!r.ok) throw new Error(`${new URL(url).host} ${r.status}`);
  return (await r.json()) as T;
}

const year = (v: unknown): number | null => {
  // Wikidata の時刻「+1902-00-00T00:00:00Z」
  const m = typeof v === "string" ? v.match(/^([+-])(\d{1,4})-/) : null;
  return m ? (m[1] === "-" ? -1 : 1) * Number(m[2]) : null;
};

interface WdClaim {
  mainsnak?: { datavalue?: { value?: { time?: string; id?: string } } };
  rank?: string;
}

function claimYears(claims: Record<string, WdClaim[]> | undefined, prop: string): number[] {
  return (claims?.[prop] ?? [])
    .filter((c) => c.rank !== "deprecated")
    .map((c) => year(c.mainsnak?.datavalue?.value?.time))
    .filter((y): y is number => y != null);
}

export async function nearby(lat: number, lon: number, { radius = 450, limit = 30 } = {}): Promise<Place[]> {
  const api = "https://en.wikipedia.org/w/api.php";
  const q = new URLSearchParams({
    action: "query",
    format: "json",
    formatversion: "2",
    generator: "geosearch",
    ggscoord: `${lat}|${lon}`,
    ggsradius: String(radius),
    ggslimit: String(limit),
    prop: "coordinates|pageprops|extracts|langlinks|info",
    inprop: "url",
    ppprop: "wikibase_item",
    exintro: "0",
    explaintext: "1",
    exsectionformat: "plain",
    exchars: "2400",
    exlimit: "max",
    lllang: "ja",
    lllimit: "max",
    colimit: "max",
  });
  type Page = {
    pageid: number;
    title: string;
    fullurl: string;
    coordinates?: { lat: number; lon: number; dist?: number }[];
    pageprops?: { wikibase_item?: string };
    extract?: string;
    langlinks?: { title: string }[];
  };
  const d = await getJson<{ query?: { pages: Page[] } }>(`${api}?${q}`);
  const pages = d.query?.pages ?? [];
  const qids = pages.map((p) => p.pageprops?.wikibase_item).filter((x): x is string => !!x);

  // Wikidata：年と種類
  const wd: Record<string, { claims?: Record<string, WdClaim[]> }> = {};
  for (let k = 0; k < qids.length; k += 50) {
    const ids = qids.slice(k, k + 50).join("|");
    const r = await getJson<{ entities: typeof wd }>(
      `https://www.wikidata.org/w/api.php?action=wbgetentities&format=json&props=claims&ids=${ids}`,
    );
    Object.assign(wd, r.entities);
  }
  const kindIds = new Set<string>();
  for (const e of Object.values(wd)) for (const c of e.claims?.P31 ?? []) if (c.mainsnak?.datavalue?.value?.id) kindIds.add(c.mainsnak.datavalue.value.id);
  const kindName: Record<string, string> = {};
  const kl = [...kindIds];
  for (let k = 0; k < kl.length; k += 50) {
    const r = await getJson<{ entities: Record<string, { labels?: { en?: { value: string } } }> }>(
      `https://www.wikidata.org/w/api.php?action=wbgetentities&format=json&props=labels&languages=en&ids=${kl.slice(k, k + 50).join("|")}`,
    );
    for (const [id, e] of Object.entries(r.entities)) kindName[id] = e.labels?.en?.value ?? id;
  }

  return pages
    .filter((p) => p.coordinates?.length)
    .map((p) => {
      const qid = p.pageprops?.wikibase_item ?? null;
      const claims = qid ? wd[qid]?.claims : undefined;
      const built = [...claimYears(claims, "P571"), ...claimYears(claims, "P1619")];
      const gone = claimYears(claims, "P576");
      const c = p.coordinates![0];
      return {
        pageid: p.pageid,
        title: p.title,
        titleJa: p.langlinks?.[0]?.title ?? null,
        lat: c.lat,
        lon: c.lon,
        dist: Math.round(distM(lat, lon, c.lat, c.lon)),
        url: p.fullurl,
        qid,
        extract: (p.extract ?? "").trim(),
        built: built.length ? Math.min(...built) : null,
        gone: gone.length ? Math.max(...gone) : null,
        kinds: (claims?.P31 ?? []).map((c) => kindName[c.mainsnak?.datavalue?.value?.id ?? ""] ?? "").filter(Boolean),
      };
    })
    .sort((a, b) => a.dist - b.dist);
}

export function distM(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371008.8,
    r = Math.PI / 180;
  const a = Math.sin(((lat2 - lat1) * r) / 2) ** 2 + Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin(((lon2 - lon1) * r) / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

/** 地図の年に、その場所があったか（コードで決める。AI には決めさせない） */
export type Status = "then-and-now" | "then-only" | "after" | "gone-before" | "unknown";
// Wikidata に「なくなった年」がなくても、記事の冒頭に「取り壊された・閉鎖された」とあれば今はないとみる
// （評価で、廃止された高架鉄道の駅などに Wikidata の P576 がないものが多かった）
// 「faced with demolition」「a defunct school（前身）」「the other towers were destroyed」を拾わないよう、主語が単数の言い方だけ
const GONE_RE = /\b(?:was|has been)\s+(?:later\s+|subsequently\s+|eventually\s+)?(?:demolished|razed|torn down|closed|abandoned|destroyed)\b|\b(?:demolished|razed|torn down) in \d{4}|\bclosed (?:on|in) (?:[A-Z][a-z]+ \d|\d{4})/i;
export const goneInText = (extract: string) => GONE_RE.test(extract.slice(0, 1200));

export function statusAt(p: Pick<Place, "built" | "gone"> & { extract?: string }, y: number): Status {
  if (p.built != null && p.built > y) return "after";
  if (p.gone != null && p.gone <= y) return "gone-before"; // 地図より前になくなった（地図にもない）
  if (p.built == null) return "unknown";
  if (p.gone != null) return "then-only";
  return p.extract && goneInText(p.extract) ? "then-only" : "then-and-now";
}
