// Avalia o caminho IA + merge nas mensagens de teste (não é teste automático): npm run eval [-- --model <id>]
import { loadFixtures, pickModelId, runBench, startEngine } from "./common.mjs";

const id = pickModelId();
const engine = await startEngine(id);
const { backend } = engine.status();
console.log(`Modelo ${id} (${backend})`);

const fixtures = loadFixtures();
const r = await runBench(engine, fixtures);

console.log("\nAcerto por campo:");
for (const [key, h] of Object.entries(r.perField)) console.log(`  ${key.padEnd(12)} ${h.ok}/${h.total} (${Math.round((100 * h.ok) / h.total)}%)`);
if (r.misses.length) console.log(`\nErros:\n  ${r.misses.join("\n  ")}`);
console.log(`\nMensagens 100% certas: ${r.ok}/${r.total} (${Math.round(r.accuracy * 100)}%)`);
console.log(`Tempo: média ${r.avgMs} ms | p90 ${r.p90Ms} ms por mensagem (${r.total} mensagens)`);
await engine.close();
