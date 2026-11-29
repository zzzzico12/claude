import type { Source } from "@advent/attribution";

// 出典は画面と README に出す（利用条件は 2026-11-29 に確認）
export const sources: Source[] = [
  {
    name: "鳥の声の分類モデル（BirdNET+ V3.0）",
    provider: "BirdNET team（K. Lisa Yang Center for Conservation Bioacoustics・Chemnitz University of Technology）",
    url: "https://zenodo.org/records/24362980",
    license: "Apache 2.0 と、許される使い方の決まり（Acceptable Use Policy）",
    licenseUrl: "https://github.com/birdnet-team/model-converter/blob/main/MODEL_LICENSE.md",
    retrievedAt: "2026-11-29",
  },
  {
    name: "鳥の観察記録",
    provider: "GBIF（地球規模生物多様性情報機構）",
    url: "https://www.gbif.org/",
    license: "記録ごとに CC0・CC BY・CC BY-NC。数を数えるだけに使う",
    licenseUrl: "https://www.gbif.org/terms",
    retrievedAt: "聞き分けるたびに",
  },
  {
    name: "試しの録音（ウグイス）",
    provider: "Wikimedia Commons「Japanese nightingale note01.ogg」",
    url: "https://commons.wikimedia.org/wiki/File:Japanese_nightingale_note01.ogg",
    license: "CC BY-SA 3.0",
    licenseUrl: "https://creativecommons.org/licenses/by-sa/3.0/",
    retrievedAt: "押したときに読み込む",
  },
];
