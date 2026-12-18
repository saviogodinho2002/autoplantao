// Catálogo de modelos locais (GGUF) e onde ficam em disco.
import fs from "node:fs";
import path from "node:path";

/** `ramMB` = memória aproximada em uso (arquivo * 1,2 + 400 MB, arredondada pra 100). */
const model = (id, friendly, label, profile, sizeMB, license, uri, recommended = false) => ({
    id,
    friendly,
    label,
    profile,
    sizeMB,
    ramMB: Math.round((sizeMB * 1.2 + 400) / 100) * 100,
    license,
    uri,
    recommended,
});

// Catálogo final (medido em CPU): os ids viram o nome do arquivo (`${id}.gguf`).
export const MODELS = [
    model("lfm2.5-350m", "Mais rápido", "LFM2.5 350M", "Responde mais rápido e é bem leve. Pode errar um pouco mais em mensagens confusas.", 229, "LFM Open License", "hf:LiquidAI/LFM2.5-350M-GGUF/LFM2.5-350M-Q4_K_M.gguf"),
    model("qwen3.5-0.8b", "Recomendado", "Qwen3.5 0.8B", "O melhor equilíbrio: rápido e certeiro na maioria dos computadores.", 508, "Apache 2.0", "hf:unsloth/Qwen3.5-0.8B-GGUF/Qwen3.5-0.8B-Q4_K_M.gguf", true),
    model("qwen3.5-2b", "Mais preciso", "Qwen3.5 2B", "Entende melhor mensagens bagunçadas, mas demora um pouco mais.", 1222, "Apache 2.0", "hf:unsloth/Qwen3.5-2B-GGUF/Qwen3.5-2B-Q4_K_M.gguf", false),
];

export const findModel = (id) => MODELS.find((m) => m.id === id) ?? null;

export const modelPath = (modelsDir, id) => path.join(modelsDir, `${id}.gguf`);

/** Baixado = o .gguf existe e não está vazio (o downloader só renomeia ao terminar). */
export function isDownloaded(modelsDir, id) {
    try {
        return fs.statSync(modelPath(modelsDir, id)).size > 0;
    } catch {
        return false;
    }
}

/** Quanto da memória do computador o modelo pode ocupar pra "caber". */
const RAM_SHARE = 0.6;
const GOOD_ACCURACY = 0.9;
const GOOD_AVG_MS = 2000;

/**
 * Qual modelo recomendar neste computador (id ou null). Função pura.
 * Com medições: entre baixados e medidos com acerto >= 90% e média <= 2 s, o de maior acerto
 * (empate: o mais rápido); senão o medido mais rápido com acerto >= 90%. Sem medições: o
 * `recommended` do catálogo se couber; senão o maior que couber com até 800 MB.
 */
export function pickRecommended(models) {
    const good = models.filter((m) => m.downloaded && m.bench && m.bench.accuracy >= GOOD_ACCURACY);
    const fast = good.filter((m) => m.bench.avgMs <= GOOD_AVG_MS).sort((a, b) => b.bench.accuracy - a.bench.accuracy || a.bench.avgMs - b.bench.avgMs);
    if (fast.length) return fast[0].id;
    const quickest = [...good].sort((a, b) => a.bench.avgMs - b.bench.avgMs);
    if (quickest.length) return quickest[0].id;
    const catalog = models.find((m) => m.recommended && m.fits);
    if (catalog) return catalog.id;
    const small = models.filter((m) => m.fits && m.sizeMB <= 800).sort((a, b) => b.sizeMB - a.sizeMB);
    return small[0]?.id ?? null;
}

/**
 * Catálogo no formato `AiModel` do contrato.
 * @param {string} modelsDir
 * @param {{bench?: Record<string, object>, system?: {ramMB?: number}}} [extra] medições por id e dados do computador
 */
export function listModels(modelsDir, { bench = {}, system = {} } = {}) {
    const list = MODELS.map((m) => ({
        ...m,
        downloaded: isDownloaded(modelsDir, m.id),
        fits: system.ramMB ? m.ramMB <= system.ramMB * RAM_SHARE : true,
        bench: bench[m.id] ?? null,
    }));
    const pick = pickRecommended(list);
    return list.map((m) => ({ ...m, recommendedHere: m.id === pick }));
}
