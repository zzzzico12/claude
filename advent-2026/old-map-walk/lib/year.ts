/** 地図帳の 1 枚の発行年：巻の名前「Atlas 108. Vol. 1, [1903?].」の年を優先し、なければ Date Issued の単独の年。
 *  「1884 - 1936」のような範囲（シリーズ全体の年）は使わない */
export function sheetYear(r: { volume: string; dates: string[] }): number | null {
  const v = r.volume.match(/\b(1[6-9]\d\d)\b/);
  if (v) return Number(v[1]);
  const single = r.dates.filter((d) => !/\d\s*-\s*\d/.test(d)).flatMap((d) => d.match(/\b1[6-9]\d\d\b/g) ?? []);
  return single.length ? Number(single[0]) : null;
}
