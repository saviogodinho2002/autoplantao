// Mede velocidade e acerto do modelo ativo nas mensagens de teste (mensagens-teste.json).
import fs from "node:fs";
import { mergeExtractions, rulesComplete } from "../pipeline/merge.mjs";
import { looksLikeProposal } from "../pipeline/prefilter.mjs";
import { regexExtract } from "../pipeline/regexExtract.mjs";
import { norm } from "../pipeline/normalize.mjs";
import { splitOffers } from "../pipeline/split.mjs";

export const loadFixtures = () => JSON.parse(fs.readFileSync(new URL("./mensagens-teste.json", import.meta.url), "utf8"));

/** Campo certo? Local compara sem caixa/acentos e basta conter o esperado ("Hospital Santa Casa" serve pra "Santa Casa"); o resto é igualdade. */
export function fieldMatches(key, got, want) {
    if (key === "local") return typeof got === "string" && norm(got).includes(norm(want));
    return got === want;
}

/** Caminho IA + merge: extrai cada bloco e devolve o primeiro que é proposta (ou o primeiro). */
export async function aiPath(engine, text, now) {
    if (!looksLikeProposal(text)) return { eh_proposta: false };
    const out = [];
    for (const block of splitOffers(text)) {
        const rules = regexExtract(block, now);
        out.push(mergeExtractions(await engine.extract(block, now, { short: rulesComplete(rules) }), rules, block));
    }
    return out.find((x) => x.eh_proposta) ?? out[0];
}

/**
 * Roda as fixtures no engine e mede tempo e acerto.
 * accuracy = mensagens com TODOS os campos esperados certos / total.
 * @returns {Promise<{avgMs: number, p90Ms: number, accuracy: number, ok: number, total: number, perField: Record<string, {ok: number, total: number}>, misses: string[]}>}
 */
export async function runBench(engine, fixtures, { onProgress } = {}) {
    const perField = {};
    const misses = [];
    const times = [];
    let ok = 0;
    for (const f of fixtures) {
        const t0 = Date.now();
        const got = await aiPath(engine, f.text, new Date(f.now));
        times.push(Date.now() - t0);
        let allRight = true;
        for (const [key, want] of Object.entries(f.expect)) {
            const h = (perField[key] ??= { ok: 0, total: 0 });
            h.total += 1;
            if (fieldMatches(key, got[key], want)) h.ok += 1;
            else {
                allRight = false;
                misses.push(`${JSON.stringify(f.text.slice(0, 60))}: ${key} esperado ${want}, veio ${got[key]}`);
            }
        }
        if (allRight) ok += 1;
        onProgress?.({ done: times.length, total: fixtures.length });
    }
    const sorted = [...times].sort((a, b) => a - b);
    const total = fixtures.length;
    return {
        avgMs: total ? Math.round(times.reduce((a, b) => a + b, 0) / total) : 0,
        p90Ms: total ? sorted[Math.min(total - 1, Math.ceil(total * 0.9) - 1)] : 0,
        accuracy: total ? ok / total : 0,
        ok,
        total,
        perField,
        misses,
    };
}
