import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

const host = process.env.TAURI_DEV_HOST;

export default defineConfig({
  plugins: [react(), tailwindcss()],
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host
      ? {
          protocol: "ws",
          host,
          port: 1421,
        }
      : undefined,
    watch: {
      ignored: ["**/src-tauri/**"],
    },
    // Lokale Dev-Proxys, damit Live-Logins gegen VpMobil24 & Cevex bereits im Browser getestet werden können.
    // In der nativen Tauri-2-App übernimmt das direkt der Rust-HTTP-Client (ohne Proxy / ohne Playwright).
    proxy: {
      "/api-vpmobil": {
        target: "https://www.stundenplan24.de",
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api-vpmobil/, ""),
      },
      "/api-cevex": {
        target: "https://homeinfopoint.de",
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api-cevex/, ""),
      },
      "/api-holidays": {
        target: "https://openholidaysapi.org",
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api-holidays/, ""),
      },
    },
  },
  envPrefix: ["VITE_", "TAURI_ENV_*"],
  build: {
    target:
      process.env.TAURI_ENV_PLATFORM === "windows" ? "chrome105" : "safari13",
    minify: !process.env.TAURI_ENV_DEBUG ? "esbuild" : false,
    sourcemap: !!process.env.TAURI_ENV_DEBUG,
  },
});
