// Ponto de entrada: abre o banco, a IA e o WhatsApp e sobe a API.
import path from "node:path";
import pino from "pino";
import { createEngine } from "./ai/engine.mjs";
import { config } from "./config.mjs";
import { openDb } from "./db.mjs";
import { createPipeline } from "./pipeline/pipeline.mjs";
import { buildServer } from "./server.mjs";
import { createManager, decodeRaw } from "./whatsapp/manager.mjs";

const logger = pino({ level: config.logLevel });
const db = openDb(path.join(config.dataDir, "autoplantao.db"));
const engine = createEngine({ modelsDir: config.modelsDir, log: logger, turbo: db.settings.get().turbo });

let manager;
const pipeline = createPipeline({
    db,
    engine,
    decodeRaw,
    send: (jid, text, quoted) => manager.sendText(jid, text, quoted),
    resolvePhone: async (phone) => manager.resolvePhone(phone),
    log: logger,
});
manager = createManager({ db, authDir: config.waAuthDir, logger: logger.child({ mod: "wa" }), log: logger, onMessage: (m) => pipeline.handle(m) });

const app = await buildServer({ db, engine, manager, pipeline, config, logger, onShutdown: () => shutdown("api") });
await app.listen({ port: config.port, host: config.host });
console.log(`AutoPlantão: API em http://${config.host}:${config.port}`);

// Em segundo plano: modelo já baixado carrega; login salvo reconecta.
const { model } = db.settings.get();
engine.use(model).catch((e) => logger.error(`ia: ${e.message}`));
manager.autoConnect();

let stopping = false;
async function shutdown(signal) {
    if (stopping) return;
    stopping = true;
    console.log(`${signal}: encerrando...`);
    await app.close().catch(() => {});
    await manager.close().catch(() => {});
    await engine.close().catch(() => {});
    db.close();
    process.exit(0);
}
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
