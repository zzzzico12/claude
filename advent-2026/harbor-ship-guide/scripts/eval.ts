// 評価（pnpm eval）：港の公式の入港予定（Portnet の届け出）と、船が自分で送っている行き先が一致するか
//
// 画面の「どこへ」は、届け出がある船は届け出（公式）、ない船は「船が送る行き先」を港のコードに直したもの（lib/ports.ts）。
// 届け出のない船（ほとんど）の「どこへ」がどれくらい当たっているかを知るため、届け出のある船で、船が送る行き先と届け出をくらべる
//   - 港へ向かっている船：船が送る行き先 ＝ 届け出の港 か
//   - 港に停泊中の船：船が送る行き先 ＝ 次の港（届け出）か、今の港のまま（まだ書きかえていない）か
// 同じ港のまとまり（タリン＝タリン・ムーガ、ハミナコトカ＝コトカ・ハミナ）も一致とする数も出す
// あわせて、全部の船の「船が送る行き先」を、港・業務・空・分からない に分けた数も出す
//
// 使い方：pnpm eval（1回）、pnpm eval --rounds=4 --gap=30（30分おきに4回。同じ船の同じ届け出は1回だけ数える）
// 出力：data/eval-<時刻>.json（その回の結果）、eval/RESULTS.md（全部の回を合わせたもの。手で書いた部分は残す）
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { CATEGORY, type Category } from "../lib/ais.js";
import { portName, resolveDestination } from "../lib/ports.js";
import { allShips } from "../lib/ships.js";

const ROOT = new URL("../", import.meta.url);
const DATA = new URL("data/", ROOT);
const MARK = "<!-- ここから下は手で書いた部分（pnpm eval で作り直しても残る） -->";
const arg = (k: string, d: number) => Number(process.argv.find((a) => a.startsWith(`--${k}=`))?.split("=")[1] ?? d);
const ROUNDS = arg("rounds", 1), // --rounds=0：取らずに、保存した回から数え直すだけ
  GAP = arg("gap", 30);

// 同じ港のまとまり
// スコウヴィク（FISKV）はポルヴォーの石油港、ヴェイツィルオト（FIVEI）・アヨス（FIAJO）はケミの港
const GROUP: Record<string, string> = {
  EEMUG: "EETLL",
  EETLL: "EETLL",
  EEVAN: "EETLL",
  FIKTK: "FIKTK",
  FIHMN: "FIKTK",
  FIHEL: "FIHEL",
  FIVSS: "FIHEL",
  SEKPS: "SESTO",
  SESTO: "SESTO",
  SENYN: "SESTO",
  FISKV: "FIPRV",
  FIPRV: "FIPRV",
  FIVEI: "FIKEM",
  FIAJO: "FIKEM",
  FIKEM: "FIKEM",
};
const g = (c: string | null | undefined) => (c ? (GROUP[c] ?? c) : null);

type Outcome = "match" | "group" | "route" | "stale" | "other" | "work" | "empty" | "unknown";
interface Row {
  key: string;
  mmsi: number;
  name: string;
  cat: Category;
  state: "to" | "in";
  target: string;
  current: string | null;
  destRaw: string | null;
  destCode: string | null;
  outcome: Outcome;
}

async function round(): Promise<{ time: number; rows: Row[]; kinds: Record<string, number>; total: number }> {
  const { ships, time } = await allShips();
  const rows: Row[] = [];
  const kinds: Record<string, number> = {};
  for (const s of ships) {
    const r = resolveDestination(s.destRaw);
    kinds[r.kind === "port" ? `port-${r.how}` : r.kind] = (kinds[r.kind === "port" ? `port-${r.how}` : r.kind] ?? 0) + 1;
    const c = s.call;
    if (!c || c.state === "left") continue;
    const target = c.state === "to" ? c.port : c.next;
    if (!target) continue;
    let outcome: Outcome;
    if (r.kind !== "port") outcome = r.kind;
    else if (r.codes.includes(target)) outcome = "match";
    else if (g(r.code) === g(target) || r.codes.some((x) => g(x) === g(target))) outcome = "group";
    // 航路（「EEVAN<>FIHEL」）に届け出の港が入っている：行き先がどちら向きかは分からないが、航路としては合っている
    else if (r.kind === "port" && r.route?.some((x) => x === target || g(x) === g(target))) outcome = "route";
    else if (c.state === "in" && (r.codes.includes(c.port) || g(r.code) === g(c.port))) outcome = "stale";
    else outcome = "other";
    rows.push({ key: `${s.mmsi}:${c.id}:${c.state}`, mmsi: s.mmsi, name: s.name, cat: s.cat, state: c.state, target, current: c.state === "in" ? c.port : null, destRaw: s.destRaw, destCode: r.code, outcome });
  }
  return { time, rows, kinds, total: ships.length };
}

mkdirSync(DATA, { recursive: true });
for (let i = 0; i < ROUNDS; i++) {
  if (i) await new Promise((r) => setTimeout(r, GAP * 60_000));
  const r = await round();
  writeFileSync(new URL(`eval-${new Date(r.time).toISOString().replace(/[:.]/g, "-")}.json`, DATA), JSON.stringify(r));
  console.log(`${i + 1}回目：船 ${r.total}隻、届け出のある船 ${r.rows.length}隻`);
}

// ---------- 全部の回を合わせる ----------
const files = readdirSync(DATA).filter((f) => /^eval-.*\.json$/.test(f)).sort();
const all = files.map((f) => JSON.parse(readFileSync(new URL(f, DATA), "utf8")) as Awaited<ReturnType<typeof round>>);
const seen = new Map<string, Row>();
for (const r of all) for (const row of r.rows) if (!seen.has(row.key)) seen.set(row.key, row);
// 港のまとまりを足したときのために、保存した結果から数え直す（「別の港」「今の港のまま」→ まとまりで一致）
for (const row of seen.values())
  if ((row.outcome === "other" || row.outcome === "stale") && row.destCode && g(row.destCode) === g(row.target)) row.outcome = "group";
const rows = [...seen.values()];
const kinds: Record<string, number> = {};
let totalShips = 0;
for (const r of all) {
  totalShips += r.total;
  for (const [k, v] of Object.entries(r.kinds)) kinds[k] = (kinds[k] ?? 0) + v;
}
const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : "—");
const count = (xs: Row[], o: Outcome) => xs.filter((x) => x.outcome === o).length;

const OUT: Record<Outcome, string> = {
  match: "届け出の港と一致",
  group: "同じ港のまとまりで一致（例：タリンとムーガ）",
  route: "航路（「EEVAN<>FIHEL」など）に届け出の港が入っている",
  stale: "今の港のまま（次の港に書きかえていない）",
  other: "別の港",
  work: "業務・指示待ち（FOR ORDERS など）",
  empty: "空",
  unknown: "港に直せなかった",
};
const L: string[] = [
  "# Day 15 の評価結果",
  "",
  `- 取った回：${all.length}回（${all.map((r) => new Date(r.time).toISOString().slice(0, 16).replace("T", " ")).join("・")} UTC）`,
  `- 数えた船：入港の届け出（Portnet）があり、今の位置が届いている船。同じ船の同じ届け出は1回だけ数えた（${rows.length}件）`,
  "",
  "## 船が送っている行き先 と 港の公式の届け出",
  "",
  "| 船が送っている行き先 | 港へ向かっている船（届け出の港とくらべる） | 港に停泊中の船（届け出の次の港とくらべる） |",
  "| --- | --- | --- |",
];
const to = rows.filter((r) => r.state === "to"),
  inn = rows.filter((r) => r.state === "in");
for (const o of Object.keys(OUT) as Outcome[]) {
  if (o === "stale") {
    L.push(`| ${OUT[o]} | — | ${count(inn, o)}件（${pct(count(inn, o), inn.length)}） |`);
    continue;
  }
  L.push(`| ${OUT[o]} | ${count(to, o)}件（${pct(count(to, o), to.length)}） | ${count(inn, o)}件（${pct(count(inn, o), inn.length)}） |`);
}
L.push(`| **合計** | ${to.length}件 | ${inn.length}件 |`);
const okTo = count(to, "match") + count(to, "group"),
  okIn = count(inn, "match") + count(inn, "group");
const rtTo = okTo + count(to, "route"),
  rtIn = okIn + count(inn, "route");
L.push(
  "",
  `- 一致（同じ港のまとまりを含む）：向かっている船 **${pct(okTo, to.length)}**、停泊中の船 **${pct(okIn, inn.length)}**（${pct(count(inn, "stale"), inn.length)} は今の港のまま）`,
  `- 航路に入っているものも合わせると：向かっている船 ${pct(rtTo, to.length)}、停泊中の船 ${pct(rtIn, inn.length)}`,
  "",
);

// 種類ごと
L.push("## 種類ごと（向かっている船と停泊中の船を合わせて）", "", "| 種類 | 件数 | 一致（まとまりを含む） | 航路に入っているものも合わせて |", "| --- | --- | --- | --- |");
for (const c of Object.keys(CATEGORY) as Category[]) {
  const xs = rows.filter((r) => r.cat === c);
  if (!xs.length) continue;
  L.push(`| ${CATEGORY[c].ja} | ${xs.length} | ${pct(count(xs, "match") + count(xs, "group"), xs.length)} | ${pct(count(xs, "match") + count(xs, "group") + count(xs, "route"), xs.length)} |`);
}

// 全部の船の行き先の分け方
const kt = Object.values(kinds).reduce((a, b) => a + b, 0);
L.push(
  "",
  "## 全部の船の「船が送っている行き先」を、港のコードに直せたか",
  "",
  `${all.length}回の合計（のべ ${totalShips.toLocaleString()}隻）`,
  "",
  "| 分け方 | 数 |",
  "| --- | --- |",
  `| 港（コードで書いてあった：FIHEL・RU ULU など） | ${(kinds["port-code"] ?? 0).toLocaleString()}（${pct(kinds["port-code"] ?? 0, kt)}） |`,
  `| 港（名前で書いてあった：HELSINKI・UST LUGA など） | ${(kinds["port-name"] ?? 0).toLocaleString()}（${pct(kinds["port-name"] ?? 0, kt)}） |`,
  `| 港（航路で書いてあった：EEVAN<>FIHEL など） | ${(kinds["port-route"] ?? 0).toLocaleString()}（${pct(kinds["port-route"] ?? 0, kt)}） |`,
  `| 業務・指示待ち | ${(kinds.work ?? 0).toLocaleString()}（${pct(kinds.work ?? 0, kt)}） |`,
  `| 空 | ${(kinds.empty ?? 0).toLocaleString()}（${pct(kinds.empty ?? 0, kt)}） |`,
  `| 港に直せなかった | ${(kinds.unknown ?? 0).toLocaleString()}（${pct(kinds.unknown ?? 0, kt)}） |`,
  "",
);

// 一致しなかった例
const miss = rows.filter((r) => r.outcome === "other" || r.outcome === "unknown").slice(0, 15);
if (miss.length) {
  L.push("## 一致しなかった例（最大15件）", "", "| 船 | 届け出 | 船が送っている行き先 | 直した港 |", "| --- | --- | --- | --- |");
  for (const r of miss) L.push(`| ${r.name} | ${r.state === "to" ? "→" : `${portName(r.current)}に停泊、次は`} ${portName(r.target)}（${r.target}） | 「${r.destRaw ?? ""}」 | ${r.destCode ? `${portName(r.destCode)}（${r.destCode}）` : "—"} |`);
  L.push("");
}

const out = new URL("eval/RESULTS.md", ROOT);
const prev = existsSync(out) ? readFileSync(out, "utf8") : "";
const hand = prev.includes(MARK) ? prev.slice(prev.indexOf(MARK)) : `${MARK}\n\n## 気づいたこと\n\n（結果を見て書く）\n`;
writeFileSync(out, L.join("\n") + "\n" + hand);
console.log(L.join("\n"));
