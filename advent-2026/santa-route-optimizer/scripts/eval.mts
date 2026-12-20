// 評価（実況）：出してある実況を、もう一度その地点の事実と照合する（生成のときと同じ checkComment）。照合で外した文も数える
// 使い方：pnpm eval（scripts/eval.py のあとに動く）
import { readFileSync, existsSync } from "node:fs";
import { checkNumbers } from "@advent/ai";
import { checkComment, type CommentaryFile } from "../lib/commentary.js";
import type { StopsFile } from "../lib/data.js";

const dir = new URL("../public/data/", import.meta.url);
if (!existsSync(new URL("commentary.json", dir))) {
  console.log("## AI の実況\n\nまだ作っていない（pnpm commentary）");
  process.exit(0);
}
const c: CommentaryFile = JSON.parse(readFileSync(new URL("commentary.json", dir), "utf8"));
const sf: StopsFile = JSON.parse(readFileSync(new URL("stops.json", dir), "utf8"));
const names = [...new Set(sf.stops.flatMap((s) => [s.name ?? "", s.country]).filter(Boolean))];
const ok = c.lines.filter((l) => checkComment(l.text, l.facts, names, (t, a) => checkNumbers(t, a, { relTol: 0 })).ok).length;
const why = new Map<string, number>();
for (const l of c.lines) for (const w of l.why) why.set(w.replace(/（UTC.*?）/, ""), (why.get(w.replace(/（UTC.*?）/, "")) ?? 0) + 1);
console.log(`## AI の実況（${c.model}）\n`);
console.log(`- 出した実況の数字・地名・天気が事実と一致（もう一度照合）：${ok}/${c.lines.length}`);
console.log(`- 出した実況 ${c.lines.length}・照合で外した文 ${c.dropped.length}（${((c.dropped.length / (c.lines.length + c.dropped.length)) * 100).toFixed(0)}%）`);
console.log(`- 選んだ理由ごとの数：${[...why].map(([k, v]) => `${k} ${v}`).join("・")}`);
console.log("\n### 照合で外した文\n");
for (const d of c.dropped) console.log(`- 「${d.text}」— ${d.reason}`);
