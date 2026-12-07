// 英語のつづりの数（「fifty」「three hundred」「twenty-four」「a hundred and fifty」）と月の名前を数にする。照合の材料に足すため
const ONES: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19,
};
const TENS: Record<string, number> = { twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };
const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

export function wordNumbers(text: string): number[] {
  const out: number[] = [];
  const words = text.toLowerCase().replace(/-/g, " ").split(/[^a-z]+/);
  let cur = 0,
    total = 0,
    any = false;
  const flush = () => {
    if (any) out.push(total + cur);
    cur = 0;
    total = 0;
    any = false;
  };
  for (const w of words) {
    if (w in ONES) {
      cur += ONES[w];
      any = true;
      out.push(ONES[w]);
    } else if (w in TENS) {
      cur += TENS[w];
      any = true;
    } else if (w === "hundred" && any) cur *= 100;
    else if (w === "hundred") {
      cur = 100;
      any = true;
    } else if (w === "thousand") {
      total += (any ? cur : 1) * 1000;
      cur = 0;
      any = true;
    } else if (w === "and" && any) continue;
    else flush();
    const mi = MONTHS.indexOf(w);
    if (mi >= 0) out.push(mi + 1);
  }
  flush();
  return out;
}
