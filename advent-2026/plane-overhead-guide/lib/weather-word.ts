// 天気を一言に（画面とサーバーの両方で使うので、保存などに頼らないファイルに分ける）
import type { Metar } from "./metar.js";

/** 天気を一言に（雲の量と現象から。気象庁の「快晴・晴れ・くもり」に寄せる） */
export function weatherWord(m: Metar, lang: "ja" | "en"): string {
  const wx = m.wx ?? "";
  const ja = lang === "ja";
  if (/TS/.test(wx)) return ja ? "雷雨" : "thunderstorm";
  if (/SN/.test(wx)) return ja ? "雪" : "snow";
  if (/RA|DZ/.test(wx)) return /SH/.test(wx) ? (ja ? "にわか雨" : "showers") : ja ? "雨" : "rain";
  if (/FG/.test(wx)) return ja ? "霧" : "fog";
  if (/BR|HZ/.test(wx)) return ja ? "もや" : "mist";
  switch (m.cover) {
    case "CLR":
    case "SKC":
    case "CAVOK":
      return ja ? "快晴" : "clear";
    case "FEW":
    case "SCT":
      return ja ? "晴れ" : "fair";
    case "BKN":
      return ja ? "晴れ時々くもり" : "mostly cloudy";
    case "OVC":
      return ja ? "くもり" : "overcast";
    default:
      return ja ? "不明" : "unknown";
  }
}
