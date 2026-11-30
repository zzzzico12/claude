import type { Source } from "@advent/attribution";

// 出典は画面と README に出す（利用条件は 2026-11-30 に確認）
export const sources: Source[] = [
  {
    name: "作品の画像と説明（カイユボット・ゴッホ・北斎・広重）",
    provider: "The Art Institute of Chicago",
    url: "https://www.artic.edu/open-access/open-access-images",
    license: "CC0（パブリックドメインの作品の画像とデータ）",
    licenseUrl: "https://creativecommons.org/publicdomain/zero/1.0/",
    retrievedAt: "2026-11-30",
  },
  {
    name: "作品の画像と説明（ブリューゲル）",
    provider: "The Metropolitan Museum of Art（Open Access）",
    url: "https://www.metmuseum.org/about-the-met/policies-and-documents/open-access",
    license: "CC0",
    licenseUrl: "https://creativecommons.org/publicdomain/zero/1.0/",
    retrievedAt: "2026-11-30",
  },
  {
    name: "奥行きの推定（Depth Anything V2 Small）",
    provider: "Depth Anything（Hugging Face の onnx-community の ONNX 版）",
    url: "https://huggingface.co/depth-anything/Depth-Anything-V2-Small-hf",
    license: "Apache 2.0",
    licenseUrl: "https://www.apache.org/licenses/LICENSE-2.0",
    retrievedAt: "2026-11-30（事前に推定）",
  },
  {
    name: "隠れたところの描き足し（LaMa）",
    provider: "LaMa（Samsung AI Center・advimman/lama。Hugging Face の Carve/LaMa-ONNX の ONNX 版）",
    url: "https://github.com/advimman/lama",
    license: "Apache 2.0",
    licenseUrl: "https://www.apache.org/licenses/LICENSE-2.0",
    retrievedAt: "2026-11-30（事前に描き足し）",
  },
];
