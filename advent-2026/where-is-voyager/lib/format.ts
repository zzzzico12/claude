// 表示の形（画面と AI の両方で同じ形を使う。依存なし）
export type Lang = "ja" | "en";

/** 秒を「23時間58分」「1 d 0 h」のように */
export function duration(sec: number, lang: Lang): string {
  const d = Math.floor(sec / 86400),
    h = Math.floor((sec % 86400) / 3600),
    m = Math.round((sec % 3600) / 60);
  if (lang === "ja") return [d ? `${d}日` : "", h ? `${h}時間` : "", m || (!d && !h) ? `${m}分` : ""].join("");
  return [d ? `${d} d` : "", h ? `${h} h` : "", m || (!d && !h) ? `${m} min` : ""].filter(Boolean).join(" ");
}

/** 大きな距離（km）を「259億 km」「25.9 billion km」のように（有効数字3桁） */
export function bigKm(km: number, lang: Lang): string {
  const s3 = (x: number) => Number(x.toPrecision(3)).toLocaleString(lang === "ja" ? "ja-JP" : "en-US");
  if (lang === "ja") {
    if (km >= 1e8) return `${s3(km / 1e8)}億 km`;
    if (km >= 1e4) return `${s3(km / 1e4)}万 km`;
    return `${s3(km)} km`;
  }
  if (km >= 1e9) return `${s3(km / 1e9)} billion km`;
  if (km >= 1e6) return `${s3(km / 1e6)} million km`;
  return `${s3(km)} km`;
}
