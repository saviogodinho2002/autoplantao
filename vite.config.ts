import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
// @ts-expect-error type error without @types/node package
import process from "node:process";

const host = process.env.TAURI_DEV_HOST;
// Em Docker: API no serviço `server` (API_PROXY); HMR_CLIENT_PORT quando a página passa por um proxy.
const apiProxy = process.env.API_PROXY || "http://127.0.0.1:8787";
// Token da API local: o proxy injeta o cabeçalho, o front não precisa saber.
const apiToken = process.env.AUTOPLANTAO_TOKEN;
const hmrClientPort = process.env.HMR_CLIENT_PORT ? Number(process.env.HMR_CLIENT_PORT) : undefined;

// https://vite.dev/config/
export default defineConfig(() => ({
  plugins: [react()],
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    host: host || process.env.VITE_HOST || false,
    allowedHosts: ["autoplantao.localhost", "localhost"],
    hmr: host
      ? { protocol: "ws", host, port: 1421 }
      : hmrClientPort
        ? { clientPort: hmrClientPort }
        : undefined,
    proxy: {
      "/api": {
        target: apiProxy,
        changeOrigin: true,
        headers: apiToken ? { authorization: `Bearer ${apiToken}` } : undefined,
      },
    },
    watch: {
      ignored: ["**/src-tauri/**", "**/server/**"],
      usePolling: process.env.VITE_POLLING === "1",
    },
  },
}));
