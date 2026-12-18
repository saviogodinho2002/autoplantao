// Avalia o caminho por regras (+ split) contra mensagens realistas.
import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
import { fieldMatches } from "../src/ai/bench.mjs";
import { regexExtract } from "../src/pipeline/regexExtract.mjs";
import { looksLikeProposal } from "../src/pipeline/prefilter.mjs";
import { splitOffers } from "../src/pipeline/split.mjs";

const FIXTURES = JSON.parse(fs.readFileSync(new URL("../src/ai/mensagens-teste.json", import.meta.url), "utf8"));

/** Extração do primeiro bloco que é proposta (ou do primeiro, se nenhum). */
function rulesPath(text, now) {
    if (!looksLikeProposal(text)) return { eh_proposta: false };
    const list = splitOffers(text).map((b) => regexExtract(b, now));
    return list.find((x) => x.eh_proposta) ?? list[0];
}

test("fixtures: caminho por regras acerta todas", () => {
    const errors = [];
    for (const f of FIXTURES) {
        const got = rulesPath(f.text, new Date(f.now));
        for (const [key, want] of Object.entries(f.expect)) {
            if (!fieldMatches(key, got[key], want)) errors.push(`${JSON.stringify(f.text.slice(0, 60))}: ${key} esperado ${want}, veio ${got[key]}`);
        }
    }
    assert.deepEqual(errors, []);
});
