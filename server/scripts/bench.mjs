// Mede carga e tempo de extração do modelo: npm run bench [-- --model <id>]
import { config } from "../src/config.mjs";
import { loadFixtures, pickModelId, runBench, startEngine } from "./common.mjs";

const id = pickModelId();
const t0 = Date.now();
const engine = await startEngine(id, { download: true });
const loadMs = Date.now() - t0;
console.log(`Modelo ${id} | backend: ${engine.status().backend} | modelos em ${config.modelsDir}`);
console.log(`Carga (com aquecimento): ${loadMs} ms`);

const r = await runBench(engine, loadFixtures());
console.log(`Extração (${r.total} mensagens): média ${r.avgMs} ms | p90 ${r.p90Ms} ms | acerto ${Math.round(r.accuracy * 100)}% (${r.ok}/${r.total})`);
await engine.close();
