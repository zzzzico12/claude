// 主な港と航路（手で足したもの）。道路網（Itiner-e）は陸だけなので、海を渡る経路はここから
// 港の位置はおおよそ（Pleiades・今の港）。航路の距離は大圏距離に、海岸沿いに進む分の割り増し 1.15 倍
import { km } from "./geo.js";

export const PORTS: Record<string, { name: string; ja: string; lon: number; lat: number }> = {
  ostia: { name: "Ostia", ja: "オスティア", lon: 12.29, lat: 41.75 },
  puteoli: { name: "Puteoli", ja: "プテオリ", lon: 14.12, lat: 40.82 },
  brundisium: { name: "Brundisium", ja: "ブルンディシウム", lon: 17.94, lat: 40.64 },
  dyrrachium: { name: "Dyrrachium", ja: "デュッラキウム", lon: 19.45, lat: 41.31 },
  corinthus: { name: "Corinthus", ja: "コリントス", lon: 22.89, lat: 37.93 },
  piraeus: { name: "Piraeus", ja: "ペイライエウス", lon: 23.64, lat: 37.94 },
  rhodus: { name: "Rhodus", ja: "ロドス", lon: 28.23, lat: 36.44 },
  ephesus: { name: "Ephesus", ja: "エフェソス", lon: 27.34, lat: 37.94 },
  byzantium: { name: "Byzantium", ja: "ビュザンティオン", lon: 28.98, lat: 41.01 },
  alexandria: { name: "Alexandria", ja: "アレクサンドリア", lon: 29.92, lat: 31.2 },
  caesarea: { name: "Caesarea Maritima", ja: "カエサレア", lon: 34.89, lat: 32.5 },
  seleucia: { name: "Seleucia Pieria", ja: "セレウキア・ピエリア", lon: 35.93, lat: 36.12 },
  carthago: { name: "Carthago", ja: "カルタゴ", lon: 10.32, lat: 36.85 },
  syracusae: { name: "Syracusae", ja: "シュラクサイ", lon: 15.29, lat: 37.07 },
  messana: { name: "Messana", ja: "メッサナ", lon: 15.55, lat: 38.19 },
  panormus: { name: "Panormus", ja: "パノルムス", lon: 13.36, lat: 38.12 },
  massilia: { name: "Massilia", ja: "マッシリア", lon: 5.37, lat: 43.3 },
  narbo: { name: "Narbo", ja: "ナルボ", lon: 3.0, lat: 43.18 },
  tarraco: { name: "Tarraco", ja: "タッラコ", lon: 1.25, lat: 41.11 },
  carthagonova: { name: "Carthago Nova", ja: "カルタゴ・ノウァ", lon: -0.98, lat: 37.6 },
  gades: { name: "Gades", ja: "ガデス", lon: -6.29, lat: 36.53 },
  olisipo: { name: "Olisipo", ja: "オリシポ", lon: -9.14, lat: 38.71 },
  burdigala: { name: "Burdigala", ja: "ブルディガラ", lon: -0.58, lat: 44.84 },
  gesoriacum: { name: "Gesoriacum", ja: "ゲソリアクム", lon: 1.61, lat: 50.73 },
  dubris: { name: "Dubris", ja: "ドゥブリス", lon: 1.31, lat: 51.13 },
  caralis: { name: "Caralis", ja: "カラリス", lon: 9.11, lat: 39.22 },
  aleria: { name: "Aleria", ja: "アレリア", lon: 9.51, lat: 42.1 },
  paphos: { name: "Paphos", ja: "パフォス", lon: 32.42, lat: 34.77 },
  salamis: { name: "Salamis", ja: "サラミス（キプロス）", lon: 33.9, lat: 35.18 },
  knossos: { name: "Cnossus", ja: "クノッソス", lon: 25.13, lat: 35.34 },
  lepcis: { name: "Lepcis Magna", ja: "レプティス・マグナ", lon: 14.29, lat: 32.64 },
  caesareamaur: { name: "Caesarea (Mauretania)", ja: "カエサレア（マウレタニア）", lon: 2.19, lat: 36.61 },
  tingis: { name: "Tingis", ja: "ティンギス", lon: -5.81, lat: 35.78 },
  aquileia: { name: "Aquileia", ja: "アクイレイア", lon: 13.37, lat: 45.77 },
  ravenna: { name: "Ravenna", ja: "ラウェンナ", lon: 12.2, lat: 44.42 },
  thessalonica: { name: "Thessalonica", ja: "テッサロニカ", lon: 22.94, lat: 40.63 },
  tomis: { name: "Tomis", ja: "トミス", lon: 28.65, lat: 44.17 },
  sinope: { name: "Sinope", ja: "シノペ", lon: 35.15, lat: 42.03 },
  trapezus: { name: "Trapezus", ja: "トラペズス", lon: 39.72, lat: 41.0 },
  apollonia: { name: "Apollonia (Cyrenaica)", ja: "アポロニア（キュレナイカ）", lon: 21.97, lat: 32.9 },
  pisae: { name: "Portus Pisanus", ja: "ポルトゥス・ピサヌス", lon: 10.3, lat: 43.68 },
  genua: { name: "Genua", ja: "ゲヌア", lon: 8.93, lat: 44.41 },
  hispalis: { name: "Hispalis", ja: "ヒスパリス", lon: -6.0, lat: 37.38 },
};

/** 航路（双方向）。主な商船・旅客の航路 */
export const LANES: [string, string][] = [
  ["ostia", "carthago"], ["ostia", "massilia"], ["ostia", "caralis"], ["ostia", "aleria"], ["ostia", "pisae"], ["ostia", "puteoli"],
  ["puteoli", "alexandria"], ["puteoli", "messana"], ["puteoli", "panormus"], ["puteoli", "carthago"],
  ["messana", "syracusae"], ["syracusae", "corinthus"], ["syracusae", "alexandria"], ["syracusae", "carthago"], ["syracusae", "lepcis"], ["panormus", "carthago"],
  ["brundisium", "dyrrachium"], ["brundisium", "corinthus"], ["dyrrachium", "corinthus"], ["ravenna", "aquileia"], ["ravenna", "brundisium"], ["aquileia", "dyrrachium"],
  ["corinthus", "piraeus"], ["piraeus", "ephesus"], ["piraeus", "rhodus"], ["piraeus", "thessalonica"], ["piraeus", "knossos"], ["thessalonica", "byzantium"],
  ["ephesus", "rhodus"], ["ephesus", "byzantium"], ["rhodus", "alexandria"], ["rhodus", "paphos"], ["rhodus", "knossos"], ["knossos", "alexandria"], ["knossos", "apollonia"],
  ["paphos", "salamis"], ["paphos", "alexandria"], ["salamis", "seleucia"], ["salamis", "caesarea"], ["caesarea", "alexandria"], ["seleucia", "caesarea"],
  ["byzantium", "tomis"], ["byzantium", "sinope"], ["sinope", "trapezus"], ["tomis", "sinope"],
  ["apollonia", "alexandria"], ["apollonia", "lepcis"], ["lepcis", "carthago"],
  ["carthago", "caralis"], ["carthago", "caesareamaur"], ["caesareamaur", "carthagonova"], ["caesareamaur", "tingis"], ["tingis", "gades"],
  ["massilia", "narbo"], ["massilia", "genua"], ["massilia", "aleria"], ["massilia", "tarraco"], ["narbo", "tarraco"], ["tarraco", "carthagonova"], ["carthagonova", "gades"], ["genua", "pisae"], ["pisae", "aleria"], ["aleria", "caralis"],
  ["gades", "olisipo"], ["gades", "hispalis"], ["olisipo", "burdigala"], ["burdigala", "gesoriacum"], ["gesoriacum", "dubris"],
];

// 岬や島をまわる航路の経由点（経度・緯度）。まっすぐ結ぶと陸を横切るもの
export const VIA: Record<string, [number, number][]> = {
  "ostia-massilia": [[9.6, 43.15]], // コルシカ島の北（コルス岬）をまわる
  "massilia-aleria": [[9.5, 43.15]],
  "ostia-caralis": [[9.95, 39.1]],
  "aleria-caralis": [[9.35, 41.3], [9.9, 40.3]], // ボニファシオ海峡からサルデーニャ島の東
  "massilia-genua": [[6.0, 43.0], [7.4, 43.55]],
  "narbo-tarraco": [[3.35, 42.4], [2.3, 41.4]], // クレウス岬
  "tarraco-carthagonova": [[0.4, 38.75]], // ラ・ナオ岬
  "carthagonova-gades": [[-2.1, 36.65], [-5.35, 35.98]], // ガタ岬・ジブラルタル海峡
  "gades-olisipo": [[-8.95, 36.85], [-9.6, 38.4]], // サン・ヴィセンテ岬
  "olisipo-burdigala": [[-9.8, 39.5], [-9.6, 43.2], [-2.5, 44.8], [-1.3, 45.6]], // フィニステレ岬・ジロンド川の河口
  "burdigala-gesoriacum": [[-1.3, 45.6], [-2.6, 47.2], [-5.3, 48.4], [-2.0, 49.85]], // ウェサン島をまわる
  "puteoli-alexandria": [[15.63, 38.25]], // メッシーナ海峡
  "syracusae-corinthus": [[21.0, 38.1], [21.8, 38.33]], // コリントス湾へ
  "brundisium-corinthus": [[19.5, 39.9], [20.6, 38.4], [21.8, 38.33]],
  "dyrrachium-corinthus": [[19.3, 40.4], [20.6, 38.4], [21.8, 38.33]],
  "piraeus-thessalonica": [[24.5, 38.0], [24.0, 39.2]], // エウボイア島の東
  "thessalonica-byzantium": [[23.9, 39.9], [26.15, 40.0], [26.6, 40.35], [27.6, 40.7]], // ヘレスポントス
  "ephesus-byzantium": [[26.0, 38.8], [26.15, 40.0], [26.6, 40.35], [27.6, 40.7]],
  "paphos-salamis": [[33.0, 34.55], [34.1, 34.95]], // キプロス島の南
  "ravenna-brundisium": [[16.3, 42.2]], // ガルガーノ半島の沖
  "aquileia-dyrrachium": [[13.3, 45.4], [14.0, 44.6]], // イストリア半島をまわる
};

/** 航路の線（港 a → 経由点 → 港 b） */
export function lanePath(a: string, b: string): [number, number][] {
  const p = PORTS[a],
    q = PORTS[b];
  const via = VIA[`${a}-${b}`] ?? [...(VIA[`${b}-${a}`] ?? [])].reverse();
  return [[p.lon, p.lat], ...via, [q.lon, q.lat]];
}

/** 航路の km：線の長さに、海岸沿いや風待ちの回り道の割り増し（経由点があれば 5%、なければ 15%） */
export function laneKm(a: string, b: string): number {
  const path = lanePath(a, b);
  let d = 0;
  for (let i = 1; i < path.length; i++) d += km(path[i - 1], path[i]);
  return d * (path.length > 2 ? 1.05 : 1.15);
}
