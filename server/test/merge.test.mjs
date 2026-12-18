import assert from "node:assert/strict";
import test from "node:test";
import { clearOffer, grounded, mergeExtractions } from "../src/pipeline/merge.mjs";
import { regexExtract } from "../src/pipeline/regexExtract.mjs";

const NOW = new Date(2026, 11, 18, 10, 0); // sexta

test("grounded aceita termo presente e corta invenção", () => {
    assert.equal(grounded("Hospital Santa Casa", "Plantão na santa casa sábado"), true);
    assert.equal(grounded("São Paulo", "Plantão na santa casa sábado"), false);
    assert.equal(grounded("2026-12-18", "Plantão UTI"), false);
    assert.equal(grounded(null, "x"), false);
});

test("merge: números e horas das regras, local/setor da IA só se estiverem no texto", () => {
    const text = "Plantão UTI adulto Hospital Santa Casa sábado 19h às 07h R$ 1.500";
    const ai = {
        eh_proposta: true, confianca: 1, data: "2026-12-18", inicio: null, fim: null, duracao_h: 19,
        valor: 1500, valor_tipo: "hora", local: "Hospital Santa Casa", cidade: "São Paulo",
        setor: "UTI adulto", especialidade: "2026-12-18", obs: "sexta-feira",
    };
    const out = mergeExtractions(ai, regexExtract(text, NOW), text);
    assert.equal(out.data, "2026-12-19");
    assert.equal(out.inicio, "19:00");
    assert.equal(out.fim, "07:00");
    assert.equal(out.duracao_h, 12);
    assert.equal(out.valor_tipo, "total");
    assert.equal(out.local, "Hospital Santa Casa");
    assert.equal(out.cidade, null);
    assert.equal(out.setor, "UTI adulto");
    assert.equal(out.especialidade, null);
    assert.equal(out.obs, null);
    assert.equal(out.eh_proposta, true);
});

test("merge: valor da IA sem número no texto é descartado", () => {
    const text = "Alguém cobre PS amanhã SD? valor a combinar";
    const ai = { ...regexExtract(text, NOW), valor: 1200, valor_tipo: "total" };
    const out = mergeExtractions(ai, regexExtract(text, NOW), text);
    assert.equal(out.valor, null);
});

test("merge: valor_tipo hora da IA exige menção a hora no texto", () => {
    const text = "Alguém cobre PS do HU amanhã SD 12h? Pagamento 1200";
    const rules = { ...regexExtract(text, NOW), valor: null, valor_tipo: null };
    const out = mergeExtractions({ ...rules, valor: 1200, valor_tipo: "hora" }, rules, text);
    assert.equal(out.valor_tipo, "total");
    const t2 = "Plantão PS amanhã, pagamento 150 a hora";
    const r2 = { ...regexExtract(t2, NOW), valor: null, valor_tipo: null };
    assert.equal(mergeExtractions({ ...r2, valor: 150, valor_tipo: "hora" }, r2, t2).valor_tipo, "hora");
});

test("merge: 'plantao na unimed 10mil' não ganha data nem horário inventados", () => {
    const text = "plantao na unimed 10mil";
    const ai = {
        eh_proposta: true, confianca: 0.8, data: "2026-12-18", inicio: "07:00", fim: "19:00", duracao_h: 12,
        valor: 10000, valor_tipo: "total", local: "Unimed", cidade: null, setor: null, especialidade: null, obs: null,
    };
    const out = mergeExtractions(ai, regexExtract(text, NOW), text);
    assert.equal(out.data, null);
    assert.equal(out.inicio, null);
    assert.equal(out.fim, null);
    assert.equal(out.duracao_h, null);
    assert.equal(out.valor, 10000);
    assert.equal(out.valor_tipo, "total");
    assert.equal(out.local, "Unimed");
});

test("merge: valor da IA só se for número do texto (10k, 1.500)", () => {
    const t = "plantão PS unimed 10k";
    const r = { ...regexExtract(t, NOW), valor: null, valor_tipo: null };
    assert.equal(mergeExtractions({ ...r, valor: 10000, valor_tipo: "total" }, r, t).valor, 10000);
    assert.equal(mergeExtractions({ ...r, valor: 1000, valor_tipo: "total" }, r, t).valor, null);
    assert.equal(regexExtract("plantão amanhã 1,5k", NOW).valor, 1500);
});

test("merge: horário da IA vale quando o texto tem indício (noturno)", () => {
    const t = "plantão noturno PS unimed";
    const r = regexExtract(t, NOW);
    const out = mergeExtractions({ ...r, inicio: "19:00", fim: "07:00", duracao_h: 12 }, r, t);
    assert.equal(out.inicio, "19:00");
    assert.equal(out.duracao_h, 12);
});

test("IA não derruba oferta clara pelas regras", () => {
    const text = "Plantão UTI sábado 19h às 07h, R$ 150/h";
    const at = new Date("2026-12-14T10:00:00");
    const rules = regexExtract(text, at);
    const ai = { ...rules, eh_proposta: false, setor: "uti" };
    const out = mergeExtractions(ai, rules, text);
    assert.equal(out.eh_proposta, true);
    assert.equal(out.setor, "UTI");
});

test("clearOffer exige palavra de oferta e dado concreto", () => {
    const at = new Date("2026-12-14T10:00:00");
    const t1 = "Bom dia pessoal, hospital central hoje";
    assert.equal(clearOffer(regexExtract(t1, at), t1), false);
    const t2 = "Cobertura no PS amanhã SD";
    assert.equal(clearOffer(regexExtract(t2, at), t2), true);
});
