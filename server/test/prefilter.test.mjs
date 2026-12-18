import assert from "node:assert/strict";
import { test } from "node:test";
import { looksLikeProposal } from "../src/pipeline/prefilter.mjs";

test("plantão com detalhes passa", () => {
    assert.equal(looksLikeProposal("Plantão UTI adulto Hospital Santa Casa sábado 19h às 07h R$ 1.500"), true);
});
test("'plant' com texto longo passa sozinho", () => {
    assert.equal(looksLikeProposal("Pessoal, alguém tem plantões livres?"), true);
});
test("'plant' em texto curto demais não basta", () => {
    assert.equal(looksLikeProposal("plantão?"), false);
});
test("sinais sem a palavra plantão (>=2)", () => {
    assert.equal(looksLikeProposal("Alguém cobre PS amanhã SD 12h valor 1200?"), true);
});
test("um sinal só não basta", () => {
    assert.equal(looksLikeProposal("Qual o valor do almoço de sexta?"), false);
});
test("conversa comum não passa", () => {
    assert.equal(looksLikeProposal("bom dia grupo"), false);
    assert.equal(looksLikeProposal("parabéns dr!"), false);
});
test("data e hospital contam como sinais", () => {
    assert.equal(looksLikeProposal("vaga no hospital dia 12/03"), true);
});
import { negativeSignal } from "../src/pipeline/prefilter.mjs";

test("resposta curta e pergunta são sinal negativo", () => {
    for (const t of ["eu pego", "Eu pego!", "quero", "Tenho interesse", "eu"]) assert.ok(negativeSignal(t), t);
    assert.ok(negativeSignal("Alguém sabe quanto paga o plantão do HU?"));
    assert.ok(negativeSignal("procuro plantão de UTI sábado"));
    assert.ok(negativeSignal("Plantão de sábado já foi preenchido"));
    assert.ok(negativeSignal("vaga encerrada, obrigado"));
});
test("oferta de verdade não tem sinal negativo", () => {
    assert.equal(negativeSignal("Plantão UTI sábado 19h às 07h R$ 1.500"), null);
});
test("looksLikeProposal descarta sinal negativo mesmo com 'plantão'", () => {
    assert.equal(looksLikeProposal("Alguém sabe se tem plantão no HU sábado?"), false);
    assert.equal(looksLikeProposal("Plantão de sábado 19h já foi preenchido, valeu"), false);
    assert.equal(looksLikeProposal("eu pego"), false);
});
