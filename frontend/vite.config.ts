import { defineConfig } from "vite";
import { svelte } from "@sveltejs/vite-plugin-svelte";
import path from "path";
import svelteSvgComponent from "./plugins/svelte-svg-component";

// https://vitejs.dev/config/
export default defineConfig({
  // Keep desktop builds away from a stale/locked frontend/dist directory.
  // build.bat sets KLARK_BUILD_OUT_DIR=dist-build; normal Vite/Tauri builds keep dist.
  build: { outDir: process.env.KLARK_BUILD_OUT_DIR || "dist" },
  plugins: [svelteSvgComponent(), svelte({})],
  resolve: {
    alias: {
      $lib: path.resolve(__dirname, "./src/lib"),
      $pages: path.resolve(__dirname, "./src/lib/pages"),
      $stores: path.resolve(__dirname, "./src/lib/stores"),
      $components: path.resolve(__dirname, "./src/lib/components"),
      $assets: path.resolve(__dirname, "./src/assets"),
      $api: path.resolve(__dirname, "./src/lib/api")
    }
  }
});
