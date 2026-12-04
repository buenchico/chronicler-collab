import { defineConfig } from "vite";
import { resolve } from "node:path";

export default defineConfig({
  root: resolve(__dirname),
  build: {
    outDir: resolve(__dirname, "../server/public"),
    emptyOutDir: true
  },
  server: {
    port: 5173
  }
});
