import assert from "node:assert/strict";
import { test } from "node:test";
import { parseExport } from "../src/pipeline/whatsappExport.mjs";

test("formato Android, com continuação, sistema e mídia", () => {
    const txt = [
        "18/12/2026 09:00 - As mensagens são criptografadas de ponta a ponta.",
        "18/12/2026 10:05 - Fulano: Plantão UTI",
        "dia 22 das 7 às 19",
        "R$ 1500",
        "18/12/26 10:07 - Ciclana: <Mídia oculta>",
        "18/12/26 10:08 - Ciclana: eu pego",
        "18/12/2026 10:09 - Beltrano entrou usando o link do grupo",
    ].join("\n");
    assert.deepEqual(parseExport(txt), [
        { when: "2026-12-18T10:05:00", sender: "Fulano", text: "Plantão UTI\ndia 22 das 7 às 19\nR$ 1500" },
        { when: "2026-12-18T10:08:00", sender: "Ciclana", text: "eu pego" },
    ]);
});
test("formato iPhone, com marca invisível e imagem ocultada", () => {
    const txt = [
        "‎[18/12/2026, 10:05:33] Fulano: Plantão amanhã",
        "19h às 07h",
        "‎[18/12/2026, 10:06:00] Fulano: ‎imagem ocultada",
        "[18/12/2026, 10:07:10] Maria Silva: Alguém sabe o valor?",
    ].join("\n");
    assert.deepEqual(parseExport(txt), [
        { when: "2026-12-18T10:05:33", sender: "Fulano", text: "Plantão amanhã\n19h às 07h" },
        { when: "2026-12-18T10:07:10", sender: "Maria Silva", text: "Alguém sabe o valor?" },
    ]);
});
