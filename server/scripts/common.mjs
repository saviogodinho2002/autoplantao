// Peças comuns dos scripts de avaliação (eval/bench): fixtures, modelo e comparação.
import fs from "node:fs";
import path from "node:path";
import { createEngine } from "../src/ai/engine.mjs";
import { findModel, isDownloaded, MODELS } from "../src/ai/models.mjs";
import { config } from "../src/config.mjs";
import { openDb } from "../src/db.mjs";

export { aiPath, loadFixtures, runBench } from "../src/ai/bench.mjs";

/** `--model <id>` da linha de comando, ou o modelo ativo do banco (DATA_DIR), ou o padrão. */
export function pickModelId(argv = process.argv.slice(2)) {
    const i = argv.indexOf("--model");
    if (i >= 0) {
        const id = argv[i + 1];
        if (!findModel(id)) throw new Error(`Modelo desconhecido: ${id}. Opções: ${MODELS.map((m) => m.id).join(", ")}`);
        return id;
    }
    const file = path.join(config.dataDir, "autoplantao.db");
    if (!fs.existsSync(file)) return "qwen3.5-2b";
    const db = openDb(file);
    try {
        return db.settings.get().model;
    } finally {
        db.close();
    }
}

/** Sobe o motor com o modelo (baixa se faltar) e espera ficar pronto. */
export async function startEngine(id, { download = false } = {}) {
    const engine = createEngine({ modelsDir: config.modelsDir, log: console });
    if (isDownloaded(config.modelsDir, id)) await engine.use(id);
    else if (download) {
        console.log(`Baixando ${id}...`);
        await engine.download(id);
    } else throw new Error(`Modelo ${id} não está baixado em ${config.modelsDir}. Use o app ou rode: npm run bench -- --model ${id}`);
    while (!["ready", "error"].includes(engine.status().state)) await new Promise((r) => setTimeout(r, 500));
    if (engine.status().state === "error") throw new Error(engine.status().error);
    return engine;
}
