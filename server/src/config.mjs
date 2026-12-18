// Configuração por variáveis de ambiente.
import path from "node:path";
import { fileURLToPath } from "node:url";

const serverDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dataDir = path.resolve(serverDir, process.env.DATA_DIR || "./data");

export const config = {
    port: Number(process.env.PORT) || 8787,
    host: process.env.HOST || "127.0.0.1",
    dataDir,
    modelsDir: path.resolve(serverDir, process.env.MODELS_DIR || path.join(dataDir, "models")),
    logLevel: process.env.LOG_LEVEL || "warn",
    // Se definido, toda rota /api exige "Authorization: Bearer <token>" (SSE aceita ?token=).
    token: process.env.AUTOPLANTAO_TOKEN || null,
    // Rotas de desenvolvimento (ex.: /api/dev/simulate).
    dev: process.env.AUTOPLANTAO_DEV === "1",
    // Origens que o navegador pode usar (CORS). Extra: CORS_ORIGINS separado por vírgula.
    origins: [
        "tauri://localhost",
        "http://tauri.localhost",
        "https://tauri.localhost",
        "http://localhost:1420",
        "http://127.0.0.1:1420",
        "http://autoplantao.localhost",
        ...(process.env.CORS_ORIGINS || "").split(",").map((s) => s.trim()).filter(Boolean),
    ],
    waAuthDir: path.resolve(serverDir, process.env.WA_AUTH_DIR || path.join(dataDir, "whatsapp")),
};
