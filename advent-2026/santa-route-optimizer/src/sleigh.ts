// サンタのソリの絵（地球儀の上に出す印）。左にトナカイ 2 頭（先頭は赤い鼻）、手綱、右にソリとサンタとプレゼントの袋
// 左へ進むときの絵。右へ進むときは左右を反転する
const W = 168,
  H = 76;

function reindeer(x: number, y: number, nose: string): string {
  // 体・首・頭・角・脚（走っている形）
  return (
    `<g fill="#9a6232" stroke="#3b2414" stroke-width="1.4" stroke-linejoin="round" stroke-linecap="round">` +
    `<path d="M${x + 8} ${y + 22} L${x + 2} ${y + 34} M${x + 13} ${y + 23} L${x + 16} ${y + 35} M${x + 28} ${y + 22} L${x + 22} ${y + 34} M${x + 32} ${y + 21} L${x + 38} ${y + 32}" fill="none" stroke-width="2.6"/>` +
    `<ellipse cx="${x + 20}" cy="${y + 17}" rx="15" ry="7"/>` +
    `<path d="M${x + 8} ${y + 14} L${x + 3} ${y + 4} L${x + 9} ${y + 3} L${x + 12} ${y + 12} Z"/>` +
    `<ellipse cx="${x + 3}" cy="${y + 4}" rx="6" ry="3.8"/>` +
    `<path d="M${x + 6} ${y + 1} L${x + 9} ${y - 7} M${x + 8} ${y - 3} L${x + 12} ${y - 5} M${x + 8} ${y - 5} L${x + 5} ${y - 9}" fill="none" stroke="#c9a06a" stroke-width="1.8"/>` +
    `<path d="M${x + 34} ${y + 14} L${x + 39} ${y + 11}" fill="none" stroke-width="2"/>` +
    `</g>` +
    `<circle cx="${x - 3}" cy="${y + 5}" r="${nose === "#e63946" ? 2.6 : 1.6}" fill="${nose}"/>` +
    (nose === "#e63946" ? `<circle cx="${x - 3}" cy="${y + 5}" r="5" fill="#e63946" fill-opacity="0.35"/>` : "")
  );
}

function svg(flip: boolean): string {
  const body =
    // うすい光
    `<defs><radialGradient id="g"><stop offset="0" stop-color="#ffd166" stop-opacity="0.45"/><stop offset="1" stop-color="#ffd166" stop-opacity="0"/></radialGradient></defs>` +
    `<ellipse cx="${W / 2}" cy="${H / 2 + 4}" rx="${W / 2}" ry="${H / 2}" fill="url(#g)"/>` +
    // 手綱
    `<path d="M40 30 Q70 26 98 40" fill="none" stroke="#ffd166" stroke-width="1.6"/>` +
    `<path d="M76 32 Q88 33 98 40" fill="none" stroke="#ffd166" stroke-width="1.6"/>` +
    reindeer(10, 20, "#e63946") +
    reindeer(48, 24, "#2b1a10") +
    // プレゼントの袋
    `<path d="M140 26 Q150 14 158 26 L160 44 L138 44 Z" fill="#2a9d8f" stroke="#0f3d38" stroke-width="1.4"/>` +
    `<path d="M141 30 L158 30" stroke="#ffd166" stroke-width="2"/>` +
    // サンタ：帽子・顔・ひげ・赤い服
    `<path d="M114 22 Q122 6 132 18 L134 24 L114 24 Z" fill="#e63946" stroke="#7a1d24" stroke-width="1.2"/>` +
    `<circle cx="113" cy="21" r="3.4" fill="#fff"/>` +
    `<rect x="113" y="22.5" width="22" height="4.5" rx="2" fill="#fff"/>` +
    `<circle cx="124" cy="31" r="6" fill="#f4c7a1"/>` +
    `<path d="M117 32 Q124 46 131 32 Q124 36 117 32 Z" fill="#fff"/>` +
    `<path d="M116 42 Q124 36 134 42 L134 50 L114 50 Z" fill="#e63946" stroke="#7a1d24" stroke-width="1.2"/>` +
    `<path d="M108 44 L102 40" stroke="#e63946" stroke-width="4" stroke-linecap="round"/>` +
    // ソリ：赤い車体・金の飾り・滑り木
    `<path d="M96 42 L100 40 L104 48 L150 48 Q156 48 156 42 L156 36 L162 34 L162 46 Q162 58 150 58 L104 58 Q96 58 96 50 Z" fill="#c1121f" stroke="#fff" stroke-width="1.8" stroke-linejoin="round"/>` +
    `<path d="M106 53 L150 53" stroke="#ffd166" stroke-width="1.6"/>` +
    `<path d="M92 66 L152 66 Q162 66 164 58" fill="none" stroke="#ffd166" stroke-width="3" stroke-linecap="round"/>` +
    `<path d="M108 58 L106 66 M146 58 L146 66" stroke="#ffd166" stroke-width="2.4" stroke-linecap="round"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">${flip ? `<g transform="translate(${W} 0) scale(-1 1)">${body}</g>` : body}</svg>`;
}

const url = (s: string) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(s)}`;

/** 左へ進むとき・右へ進むときの絵（data URL） */
export const SLEIGH = { left: url(svg(false)), right: url(svg(true)), width: W, height: H };
