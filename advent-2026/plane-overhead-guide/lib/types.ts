// 機種コード（ICAO の型式記号）→ 名前。AI に「A380 の飛行機は？」と聞かれたときに、名前からコードを引くための表
// 旅客機でよく見るものだけを手で書いた（前は OpenSky が配っている型式の表を使っていたが、OpenSky のデータを使わないことにした）
// 押した1機の名前は、adsb.lol が返す名前（"BOEING 737-800" など）を出す
export const TYPE_NAMES: Record<string, [maker: string, model: string]> = {
  A19N: ["Airbus", "A319neo"],
  A20N: ["Airbus", "A320neo"],
  A21N: ["Airbus", "A321neo"],
  A318: ["Airbus", "A318"],
  A319: ["Airbus", "A319"],
  A320: ["Airbus", "A320"],
  A321: ["Airbus", "A321"],
  A332: ["Airbus", "A330-200"],
  A333: ["Airbus", "A330-300"],
  A338: ["Airbus", "A330-800neo"],
  A339: ["Airbus", "A330-900neo"],
  A343: ["Airbus", "A340-300"],
  A346: ["Airbus", "A340-600"],
  A359: ["Airbus", "A350-900"],
  A35K: ["Airbus", "A350-1000"],
  A388: ["Airbus", "A380-800"],
  BCS1: ["Airbus", "A220-100"],
  BCS3: ["Airbus", "A220-300"],
  B712: ["Boeing", "717-200"],
  B733: ["Boeing", "737-300"],
  B734: ["Boeing", "737-400"],
  B737: ["Boeing", "737-700"],
  B738: ["Boeing", "737-800"],
  B739: ["Boeing", "737-900"],
  B37M: ["Boeing", "737 MAX 7"],
  B38M: ["Boeing", "737 MAX 8"],
  B39M: ["Boeing", "737 MAX 9"],
  B3XM: ["Boeing", "737 MAX 10"],
  B744: ["Boeing", "747-400"],
  B748: ["Boeing", "747-8"],
  B752: ["Boeing", "757-200"],
  B753: ["Boeing", "757-300"],
  B762: ["Boeing", "767-200"],
  B763: ["Boeing", "767-300"],
  B764: ["Boeing", "767-400"],
  B772: ["Boeing", "777-200"],
  B77L: ["Boeing", "777-200LR"],
  B773: ["Boeing", "777-300"],
  B77W: ["Boeing", "777-300ER"],
  B778: ["Boeing", "777-8"],
  B779: ["Boeing", "777-9"],
  B788: ["Boeing", "787-8"],
  B789: ["Boeing", "787-9"],
  B78X: ["Boeing", "787-10"],
  MD11: ["Boeing", "MD-11"],
  E170: ["Embraer", "E170"],
  E75S: ["Embraer", "E175"],
  E75L: ["Embraer", "E175"],
  E190: ["Embraer", "E190"],
  E195: ["Embraer", "E195"],
  E290: ["Embraer", "E190-E2"],
  E295: ["Embraer", "E195-E2"],
  CRJ2: ["Bombardier", "CRJ200"],
  CRJ7: ["Bombardier", "CRJ700"],
  CRJ9: ["Bombardier", "CRJ900"],
  CRJX: ["Bombardier", "CRJ1000"],
  DH8D: ["De Havilland Canada", "Dash 8-400"],
  AT45: ["ATR", "ATR 42-500"],
  AT46: ["ATR", "ATR 42-600"],
  AT75: ["ATR", "ATR 72-500"],
  AT76: ["ATR", "ATR 72-600"],
  C919: ["COMAC", "C919"],
  AJ27: ["COMAC", "ARJ21"],
  SU95: ["Sukhoi", "Superjet 100"],
  A124: ["Antonov", "An-124"],
  B190: ["Beechcraft", "1900"],
  C208: ["Cessna", "208 Caravan"],
  PC12: ["Pilatus", "PC-12"],
};

/** 機種：コードそのもの（A388）か、名前の一部（A380・787・737 MAX）。ハイフン・空白を除いて比べる */
export function resolveTypes(xs: string[]): Set<string> {
  const out = new Set<string>();
  const norm = (s: string) => s.toUpperCase().replace(/[-\s]/g, "");
  for (const raw of xs) {
    const q = norm(raw);
    if (!q) continue;
    if (TYPE_NAMES[q]) out.add(q);
    else for (const [code, [maker, model]] of Object.entries(TYPE_NAMES)) if (norm(model).includes(q) || norm(maker + model).includes(q)) out.add(code);
    // A380 → A388 のように、名前に「380」が入っていなくてもコードの頭で当たるもの
    if (!out.size && /^[AB]\d{3}$/.test(q)) for (const code of Object.keys(TYPE_NAMES)) if (code.startsWith(q.slice(0, 3))) out.add(code);
  }
  return out;
}
