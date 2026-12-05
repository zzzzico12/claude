import type { Source } from "@advent/attribution";

// 出典は画面と README に出す（利用条件は 2026-12-05 に確認）
const CC0 = "https://creativecommons.org/publicdomain/zero/1.0/";
export const sources: Source[] = [
  { name: "作品の画像と説明", provider: "The Art Institute of Chicago（API・IIIF）", url: "https://www.artic.edu/open-access/open-access-images", license: "CC0（パブリックドメインの作品）", licenseUrl: CC0, retrievedAt: "2026-12-05" },
  { name: "作品の画像と説明", provider: "The Metropolitan Museum of Art（Open Access API）", url: "https://www.metmuseum.org/about-the-met/policies-and-documents/open-access", license: "CC0", licenseUrl: CC0, retrievedAt: "2026-12-05" },
  { name: "作品の画像と説明", provider: "The Cleveland Museum of Art（Open Access API）", url: "https://openaccess-api.clevelandart.org/", license: "CC0", licenseUrl: CC0, retrievedAt: "2026-12-05" },
  { name: "作品の画像と説明", provider: "Rijksmuseum, Amsterdam（data.rijksmuseum.nl・IIIF）", url: "https://data.rijksmuseum.nl/", license: "データは CC0、画像は Public Domain Mark", licenseUrl: "https://creativecommons.org/publicdomain/mark/1.0/", retrievedAt: "2026-12-05" },
  { name: "作品・作家・芸術運動のつながり", provider: "Wikidata", url: "https://www.wikidata.org/", license: "CC0", licenseUrl: CC0, retrievedAt: "2026-12-05" },
  { name: "画像のベクトル化（CLIP ViT-B/32）", provider: "OpenAI CLIP（Xenova の ONNX 版）", url: "https://huggingface.co/Xenova/clip-vit-base-patch32", license: "MIT", licenseUrl: "https://github.com/openai/CLIP/blob/main/LICENSE", retrievedAt: "2026-12-05（一覧は事前に計算。自分の絵はブラウザで int8 版）" },
  { name: "画像のベクトル化（DINOv2 small）", provider: "Meta DINOv2（Xenova の ONNX 版）", url: "https://huggingface.co/facebook/dinov2-small", license: "Apache 2.0", licenseUrl: "https://www.apache.org/licenses/LICENSE-2.0", retrievedAt: "2026-12-05（一覧は事前に計算。自分の絵はブラウザで int8 版）" },
];
