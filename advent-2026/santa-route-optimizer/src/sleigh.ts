// サンタのソリの絵（地球儀の上に出す印）。月の前を飛ぶ影絵のような、1 色のシルエット
// トナカイ 3 頭（跳ぶ姿）・手綱・サンタと袋を乗せたソリ・後ろにこぼれる光の粒。左へ進むときの絵で、右へは左右を反転する
const W = 336,
  H = 96;
const INK = "#fff4d6";

/** トナカイ 1 頭（左向き・跳ぶ姿）。(x, y) は鼻先のあたり */
function reindeer(x: number, y: number, s = 1): string {
  return (
    `<g transform="translate(${x} ${y}) scale(${s})">` +
    // 頭・首・体（ひと続きの形）
    `<path d="M0 6 C2 3 6 2 9 3 L12 1 C14 0 15 2 14 4 C17 8 20 12 26 14 C34 12 46 12 52 16 C56 18 57 22 54 24 C48 27 36 27 28 25 C22 24 16 20 12 14 C10 12 8 10 5 10 C2 10 -1 9 0 6 Z" fill="${INK}"/>` +
    // 角（枝分かれ）
    `<path d="M11 2 C11 -4 9 -8 5 -11 M10 -3 C7 -4 5 -6 4 -8 M12 1 C15 -4 19 -6 22 -10 M16 -3 C18 -6 18 -9 17 -12" fill="none" stroke="${INK}" stroke-width="2" stroke-linecap="round"/>` +
    // まえ脚（折りたたんで前へ）・うしろ脚（うしろへ伸ばす）
    `<path d="M24 23 C20 26 16 26 12 28 C10 29 9 31 10 33 M30 24 C27 28 24 30 20 31" fill="none" stroke="${INK}" stroke-width="3" stroke-linecap="round"/>` +
    `<path d="M48 24 C54 27 60 28 66 26 M44 25 C50 30 56 33 62 34" fill="none" stroke="${INK}" stroke-width="3" stroke-linecap="round"/>` +
    // しっぽ
    `<path d="M54 17 C58 14 60 15 59 18" fill="none" stroke="${INK}" stroke-width="2.4" stroke-linecap="round"/>` +
    `</g>`
  );
}

function body(): string {
  // 後ろにこぼれる光の粒（だんだん小さく・薄く）
  const dust = Array.from({ length: 9 }, (_, i) => {
    const x = 286 + i * 5.6,
      y = 76 + Math.sin(i * 1.3) * 5 - i * 1.4;
    return `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${(2.6 - i * 0.24).toFixed(2)}" fill="#ffd166" fill-opacity="${(0.95 - i * 0.1).toFixed(2)}"/>`;
  }).join("");
  return (
    // 紺のふち（金色に光る道や町の明かりの上でも、形が浮いて見えるように）と、金色の光
    `<defs><filter id="g" x="-20%" y="-40%" width="140%" height="180%">` +
    `<feMorphology in="SourceAlpha" operator="dilate" radius="2" result="d"/><feFlood flood-color="#0b1433" flood-opacity=".9"/><feComposite in2="d" operator="in" result="edge"/>` +
    `<feGaussianBlur in="d" stdDeviation="4" result="b"/><feFlood flood-color="#ffc94d" flood-opacity=".75"/><feComposite in2="b" operator="in" result="glow"/>` +
    `<feMerge><feMergeNode in="glow"/><feMergeNode in="edge"/><feMergeNode in="SourceGraphic"/></feMerge></filter></defs>` +
    `<g filter="url(#g)">` +
    reindeer(6, 30, 0.92) +
    reindeer(72, 36, 0.92) +
    reindeer(138, 42, 0.92) +
    // 手綱（細い線でつなぐ）
    `<path d="M20 40 C60 44 100 48 140 52 C170 55 188 58 204 60" fill="none" stroke="${INK}" stroke-width="1.2" stroke-opacity=".85"/>` +
    // ソリ：くるりと巻いた前と、長い滑り木
    `<path d="M200 68 C196 60 200 54 206 56 C211 58 210 64 205 64 L214 74 L258 74 C266 74 270 68 270 60 L276 58 L276 70 C276 80 268 84 258 84 L214 84 C206 84 202 78 200 68 Z" fill="${INK}"/>` +
    `<path d="M192 92 L262 92 C272 92 278 88 280 80" fill="none" stroke="${INK}" stroke-width="3" stroke-linecap="round"/>` +
    `<path d="M192 92 C186 92 186 86 191 86" fill="none" stroke="${INK}" stroke-width="2.6" stroke-linecap="round"/>` +
    `<path d="M222 84 L220 92 M256 84 L256 92" stroke="${INK}" stroke-width="2.6" stroke-linecap="round"/>` +
    // 袋
    `<path d="M248 72 C246 62 250 52 258 50 C266 50 270 58 268 72 Z" fill="${INK}"/>` +
    `<path d="M256 50 C256 46 260 45 261 48" fill="none" stroke="${INK}" stroke-width="2" stroke-linecap="round"/>` +
    // サンタ：体・手綱を持つ腕・頭・ひげ・帽子（先が後ろへ垂れる）
    `<path d="M222 74 C220 62 226 54 234 54 C242 54 246 62 244 74 Z" fill="${INK}"/>` +
    `<path d="M226 60 C220 60 214 60 206 60" fill="none" stroke="${INK}" stroke-width="3.4" stroke-linecap="round"/>` +
    `<circle cx="233" cy="47" r="6" fill="${INK}"/>` +
    `<path d="M227 48 C227 56 239 56 239 48 Z" fill="${INK}"/>` +
    `<path d="M227 44 C228 36 236 33 242 36 C246 38 248 42 249 46 C246 43 242 42 239 43 Z" fill="${INK}"/>` +
    `<circle cx="250" cy="47" r="2.6" fill="${INK}"/>` +
    `</g>` +
    dust
  );
}

function svg(flip: boolean): string {
  const b = body();
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H + 6}" width="${W}" height="${H + 6}">${flip ? `<g transform="translate(${W} 0) scale(-1 1)">${b}</g>` : b}</svg>`;
}

const url = (s: string) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(s)}`;

/** 左へ進むとき・右へ進むときの絵（data URL） */
export const SLEIGH = { left: url(svg(false)), right: url(svg(true)), width: W, height: H + 6 };
