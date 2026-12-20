// WMO の天気コード（Open-Meteo の weather_code）→ 日本語と絵文字
// https://open-meteo.com/en/docs の「WMO Weather interpretation codes」
const CODES: [number[], string, string][] = [
  [[0], "快晴", "☀️"],
  [[1], "晴れ", "🌤️"],
  [[2], "くもり時々晴れ", "⛅"],
  [[3], "くもり", "☁️"],
  [[45, 48], "霧", "🌫️"],
  [[51, 53, 55], "霧雨", "🌦️"],
  [[56, 57], "凍る霧雨", "🌧️"],
  [[61, 63, 65], "雨", "🌧️"],
  [[66, 67], "凍る雨", "🌧️"],
  [[71, 73, 75], "雪", "🌨️"],
  [[77], "雪あられ", "🌨️"],
  [[80, 81, 82], "にわか雨", "🌦️"],
  [[85, 86], "にわか雪", "🌨️"],
  [[95], "雷雨", "⛈️"],
  [[96, 99], "ひょうを伴う雷雨", "⛈️"],
];

export function weatherJa(code: number | null | undefined): { ja: string; icon: string } {
  if (code == null) return { ja: "不明", icon: "❔" };
  for (const [cs, ja, icon] of CODES) if (cs.includes(code)) return { ja, icon };
  return { ja: "不明", icon: "❔" };
}

/** 雪が降っているか（天気コードか降雪量） */
export const isSnow = (code: number | null | undefined, snow: number | null | undefined) =>
  (code != null && [71, 73, 75, 77, 85, 86].includes(code)) || (snow != null && snow > 0);
