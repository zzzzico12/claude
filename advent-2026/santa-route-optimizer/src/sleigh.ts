// サンタのソリの絵（地球儀の上に出す印）。左へ進むときの絵で、右へ進むときは左右を反転する
// 丸みのあるイラスト：トナカイ 2 頭（先頭は光る赤い鼻）・金の手綱・くるりと巻いたソリ・手を振るサンタ・プレゼントの袋
const W = 232,
  H = 104;

const DEFS =
  `<defs>` +
  `<radialGradient id="glow"><stop offset="0" stop-color="#fff6c8" stop-opacity=".55"/><stop offset=".6" stop-color="#ffd166" stop-opacity=".18"/><stop offset="1" stop-color="#ffd166" stop-opacity="0"/></radialGradient>` +
  `<linearGradient id="fur" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#d79a5e"/><stop offset="1" stop-color="#9c6131"/></linearGradient>` +
  `<linearGradient id="red" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ff5d6c"/><stop offset="1" stop-color="#c8102e"/></linearGradient>` +
  `<linearGradient id="gold" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffe08a"/><stop offset="1" stop-color="#e8a317"/></linearGradient>` +
  `<linearGradient id="sack" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#b7834f"/><stop offset="1" stop-color="#7d5430"/></linearGradient>` +
  `<radialGradient id="nose"><stop offset="0" stop-color="#ff9aa2"/><stop offset=".45" stop-color="#ff2e4d"/><stop offset="1" stop-color="#ff2e4d" stop-opacity="0"/></radialGradient>` +
  `</defs>`;

/** トナカイ 1 頭（左向き）。x, y は体の左上の目安 */
function reindeer(x: number, y: number, lead: boolean): string {
  const o = "#4a2c14";
  return (
    `<g transform="translate(${x} ${y})" stroke="${o}" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round">` +
    // うしろ脚・まえ脚（走る形）とひづめ
    `<path d="M40 30 Q46 38 52 42 M46 28 Q54 34 60 34" fill="none" stroke="url(#fur)" stroke-width="5.5"/>` +
    `<path d="M14 30 Q8 38 2 40 M20 31 Q18 40 14 46" fill="none" stroke="url(#fur)" stroke-width="5.5"/>` +
    `<path d="M51 41 l3 2 M59 33 l3 1 M2 39 l-3 2 M14 45 l-1 3" stroke="${o}" stroke-width="4"/>` +
    // しっぽ・体・おなか
    `<path d="M54 16 q8 -4 7 4 q-3 1 -7 0 z" fill="#fff" />` +
    `<ellipse cx="34" cy="22" rx="22" ry="11" fill="url(#fur)"/>` +
    `<path d="M20 26 Q34 34 48 26 Q34 30 20 26 Z" fill="#f6e4c8" stroke="none"/>` +
    // 首輪と鈴
    `<path d="M10 16 Q16 24 20 30" fill="none" stroke="#e63946" stroke-width="4.5"/>` +
    `<circle cx="16" cy="25" r="3.2" fill="url(#gold)" stroke="#9a6a00" stroke-width="1"/>` +
    // 首と頭
    `<path d="M20 18 Q12 12 8 2 L16 -2 Q20 8 26 14 Z" fill="url(#fur)"/>` +
    `<ellipse cx="5" cy="-2" rx="9" ry="6.5" fill="url(#fur)"/>` +
    `<ellipse cx="-3" cy="0" rx="4.2" ry="3.4" fill="#e9c79c" stroke="none"/>` +
    // 耳・角（くるりと枝分かれ）
    `<path d="M11 -7 q6 -3 7 2 q-4 2 -7 -2 z" fill="#c78a52"/>` +
    `<path d="M7 -8 C6 -15 2 -18 -2 -21 M5 -14 C9 -17 11 -20 11 -24 M9 -9 C14 -13 18 -13 21 -17 M15 -12 C16 -16 20 -19 22 -21" fill="none" stroke="#f1d29a" stroke-width="3"/>` +
    // 目（白い光）と口
    `<circle cx="4" cy="-4" r="2.4" fill="#2b1a0d" stroke="none"/><circle cx="4.8" cy="-4.8" r=".9" fill="#fff" stroke="none"/>` +
    `<path d="M-2 3 q2 1.5 4 0" fill="none" stroke-width="1.2"/>` +
    // 鼻（先頭は光る赤い鼻）
    (lead
      ? `<circle cx="-7" cy="-1" r="9" fill="url(#nose)" stroke="none"/><circle cx="-7" cy="-1" r="3.4" fill="#ff2e4d" stroke="#a3001b" stroke-width="1"/><circle cx="-8" cy="-2" r="1" fill="#fff" stroke="none"/>`
      : `<circle cx="-7" cy="-1" r="2.6" fill="#3b2414" stroke="none"/>`) +
    `</g>`
  );
}

function body(): string {
  return (
    `<ellipse cx="${W / 2}" cy="${H / 2 + 6}" rx="${W / 2}" ry="${H / 2}" fill="url(#glow)"/>` +
    // 手綱（金）
    `<path d="M24 60 Q60 50 86 62 Q118 74 146 68" fill="none" stroke="url(#gold)" stroke-width="2.4"/>` +
    `<path d="M88 62 Q116 58 146 66" fill="none" stroke="url(#gold)" stroke-width="2"/>` +
    reindeer(22, 44, true) +
    reindeer(84, 50, false) +
    // プレゼントの袋とのぞく箱
    `<rect x="196" y="38" width="13" height="12" rx="2" fill="#2a9d8f" stroke="#145a52" stroke-width="1.2"/><path d="M202.5 38 v12 M196 44 h13" stroke="#ffd166" stroke-width="2"/>` +
    `<rect x="186" y="42" width="11" height="10" rx="2" fill="#7b61ff" stroke="#3f2fa3" stroke-width="1.2"/><path d="M191.5 42 v10" stroke="#ff8fab" stroke-width="2"/>` +
    `<path d="M182 52 Q186 44 198 46 Q214 44 214 54 L214 70 Q198 76 182 70 Z" fill="url(#sack)" stroke="#5a3a1e" stroke-width="1.4"/>` +
    `<path d="M184 54 Q198 58 212 54" fill="none" stroke="#e63946" stroke-width="2.6"/>` +
    // サンタ：体（赤い服と白い縁）・手を振る腕
    `<path d="M150 70 Q150 52 166 50 Q182 52 182 70 Z" fill="url(#red)" stroke="#8d0c22" stroke-width="1.4"/>` +
    `<path d="M164 50 L166 70" stroke="#fff" stroke-width="4"/>` +
    `<path d="M152 58 Q142 50 140 40" fill="none" stroke="url(#red)" stroke-width="7" stroke-linecap="round"/>` +
    `<circle cx="140" cy="38" r="4.6" fill="#fff" stroke="#d9d9d9"/>` +
    // 顔・ほっぺ・もこもこのひげ・目
    `<circle cx="166" cy="38" r="9" fill="#ffd2b3" stroke="#e0a07c" stroke-width="1"/>` +
    `<circle cx="160.5" cy="40" r="2.6" fill="#ff8fa3" opacity=".8"/>` +
    `<path d="M156 40 Q156 56 166 58 Q176 56 176 40 Q172 46 166 46 Q160 46 156 40 Z" fill="#fff" stroke="#e3e3e3" stroke-width="1"/>` +
    `<path d="M161 45 q5 -3 10 0" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round"/>` +
    `<circle cx="163" cy="36" r="1.5" fill="#3a2315"/>` +
    // 帽子（ぽんぽんが後ろに垂れる）
    `<path d="M157 31 Q160 16 176 18 Q190 22 190 34 Q182 26 176 30 Z" fill="url(#red)" stroke="#8d0c22" stroke-width="1.4"/>` +
    `<circle cx="191" cy="35" r="4.4" fill="#fff" stroke="#dcdcdc"/>` +
    `<rect x="154" y="29" width="25" height="6.5" rx="3.2" fill="#fff" stroke="#dcdcdc"/>` +
    // ソリ：くるりと巻いた前・赤い車体・金の縁・滑り木
    `<path d="M140 70 Q132 70 132 62 Q132 54 140 56 Q146 58 144 64 L150 76 L214 76 Q222 76 222 66 L222 58 L230 56 L230 72 Q230 90 212 90 L156 90 Q142 90 140 80 Z" fill="url(#red)" stroke="#fff" stroke-width="2.2" stroke-linejoin="round"/>` +
    `<path d="M152 83 L222 83" stroke="url(#gold)" stroke-width="2.4"/>` +
    `<circle cx="138" cy="62" r="2.4" fill="url(#gold)"/>` +
    `<path d="M128 100 L214 100 Q228 100 230 90" fill="none" stroke="url(#gold)" stroke-width="4" stroke-linecap="round"/>` +
    `<path d="M128 100 Q120 100 122 94 Q124 90 128 92" fill="none" stroke="url(#gold)" stroke-width="3.4" stroke-linecap="round"/>` +
    `<path d="M162 90 L160 100 M206 90 L206 100" stroke="url(#gold)" stroke-width="3" stroke-linecap="round"/>` +
    // きらきら
    `<path d="M226 30 l2 5 5 2 -5 2 -2 5 -2 -5 -5 -2 5 -2z" fill="#fff6c8"/>` +
    `<path d="M120 26 l1.4 3.4 3.4 1.4 -3.4 1.4 -1.4 3.4 -1.4 -3.4 -3.4 -1.4 3.4 -1.4z" fill="#fff6c8"/>`
  );
}

function svg(flip: boolean): string {
  const b = body();
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-12 0 ${W + 12} ${H + 4}" width="${W + 12}" height="${H + 4}">${DEFS}${flip ? `<g transform="translate(${W - 12} 0) scale(-1 1)">${b}</g>` : b}</svg>`;
}

const url = (s: string) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(s)}`;

/** 左へ進むとき・右へ進むときの絵（data URL） */
export const SLEIGH = { left: url(svg(false)), right: url(svg(true)), width: W + 12, height: H + 4 };
