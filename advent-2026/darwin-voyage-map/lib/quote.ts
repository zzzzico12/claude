/** 引用が本文にそのままあるか（引用符・空白・大文字小文字のちがいはならす。「...」で区切った部分がどれも本文にあれば OK） */
export function quoteFound(quote: string, text: string): boolean {
  const n = (s: string) =>
    s
      .normalize("NFKC")
      .replace(/[“”"’‘'`]/g, "")
      .replace(/--/g, "—")
      .replace(/\s+/g, " ")
      .toLowerCase()
      .trim();
  const t = n(text);
  const parts = n(quote)
    .split(/\s*(?:\.\.\.|…+)\s*/)
    .map((p) => p.replace(/^[.,;:—-]+|[.,;:—-]+$/g, "").trim())
    .filter((p) => p.length >= 8);
  return parts.length > 0 && parts.every((p) => t.includes(p));
}
