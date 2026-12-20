// 画面では AI を呼ばない静的なページ（実況は前もって作る）。CesiumJS の静的ファイルだけ配る
import { cesiumAssets } from "@advent/globe/vite";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [cesiumAssets(fileURLToPath(new URL(".", import.meta.url)))],
  // CesiumJS 本体が約5MB（gzip で約1.4MB）あり、分けようがないので警告の基準を上げる
  build: { chunkSizeWarningLimit: 6000 },
});
