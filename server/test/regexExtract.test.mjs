import assert from "node:assert/strict";
import { test } from "node:test";
import { regexExtract } from "../src/pipeline/regexExtract.mjs";

const NOW = new Date(2026, 11, 18, 10, 0);
const x = (t) => regexExtract(t, NOW);

test("mensagem completa", () => {
    const r = x("Plantão UTI adulto Hospital Santa Casa sábado 19h às 07h R$ 1.500");
    assert.equal(r.eh_proposta, true);
    assert.equal(r.valor, 1500);
    assert.equal(r.valor_tipo, "total");
    assert.equal(r.inicio, "19:00");
    assert.equal(r.fim, "07:00");
    assert.equal(r.duracao_h, 12);
    assert.equal(r.data, "2026-12-19");
    assert.equal(r.setor, "UTI");
    assert.equal(r.local, "Hospital Santa Casa");
    assert.equal(r.confianca, 0.5);
});
test("valor em reais, mil e por hora", () => {
    assert.equal(x("plantão amanhã 1200 reais").valor, 1200);
    assert.equal(x("plantão amanhã 1,5 mil").valor, 1500);
    const h = x("plantão hoje R$ 120/h");
    assert.equal(h.valor, 120);
    assert.equal(h.valor_tipo, "hora");
    assert.equal(x("plantão hoje 100 reais por hora").valor_tipo, "hora");
    assert.equal(x("plantão hoje sem valor").valor, null);
});
test("SD e duração", () => {
    const r = x("Alguém cobre PS amanhã SD 12h valor 1200?");
    assert.equal(r.eh_proposta, true);
    assert.equal(r.valor, 1200);
    assert.equal(r.duracao_h, 12);
    assert.equal(r.inicio, "07:00");
    assert.equal(r.fim, "19:00");
    assert.equal(r.data, "2026-12-19");
    assert.match(r.setor, /PS/);
});
test("SN vira noturno", () => {
    const r = x("plantão SN dia 22/12");
    assert.equal(r.inicio, "19:00");
    assert.equal(r.fim, "07:00");
    assert.equal(r.data, "2026-12-22");
});
test("início sozinho com duração calcula o fim", () => {
    const r = x("plantão quinta 19h por 12h");
    assert.equal(r.inicio, "19:00");
    assert.equal(r.fim, "07:00");
    assert.equal(r.duracao_h, 12);
});
test("não proposta", () => {
    const r = x("bom dia grupo");
    assert.equal(r.eh_proposta, false);
    assert.equal(r.valor, null);
    assert.equal(r.data, null);
});
test("local para UPA e HU", () => {
    assert.equal(x("plantão UPA Centro, sábado").local, "UPA Centro");
    assert.equal(x("plantão HU Regional - noturno").local, "HU Regional");
});
