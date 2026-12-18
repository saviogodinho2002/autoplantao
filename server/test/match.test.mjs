import assert from "node:assert/strict";
import { test } from "node:test";
import { matchAll, matchObjective, overlaps } from "../src/pipeline/match.mjs";

const obj = (o = {}) => ({
    id: 1, name: "t", enabled: true, weekdays: [], startTime: null, endTime: null, minValue: null,
    valueType: "total", places: [], sectors: [], groups: [], requireAll: false, ...o,
});
const ext = (e = {}) => ({
    eh_proposta: true, confianca: 1, data: null, inicio: null, fim: null, duracao_h: null, valor: null,
    valor_tipo: null, local: null, cidade: null, setor: null, especialidade: null, obs: null, ...e,
});
const NOW = new Date(2026, 11, 18, 10, 0);
const run = (o, e, ctx = {}) => matchObjective(obj(o), ext(e), { now: NOW, ...ctx });

test("objetivo desativado reprova", () => {
    assert.equal(run({ enabled: false }, {}).ok, false);
});
test("sem restrições passa", () => {
    assert.equal(run({}, {}).ok, true);
});
test("grupos", () => {
    assert.equal(run({ groups: ["a@g.us"] }, {}, { groupJid: "a@g.us" }).ok, true);
    assert.equal(run({ groups: ["a@g.us"] }, {}, { groupJid: "b@g.us" }).ok, false);
});
test("dias da semana", () => {
    assert.equal(run({ weekdays: [6] }, { data: "2026-12-19" }).ok, true); // sábado
    assert.equal(run({ weekdays: [6] }, { data: "2026-12-18" }).ok, false); // sexta
});
test("janela noturna que vira a noite", () => {
    const o = { startTime: "19:00", endTime: "07:00" };
    const r = run(o, { inicio: "19:00", fim: "07:00" });
    assert.equal(r.ok, true);
    assert.ok(r.reasons.some((s) => s.includes("horário 19:00–07:00 dentro da janela")));
    assert.equal(run(o, { inicio: "21:00", fim: "05:00" }).ok, true);
    assert.equal(run(o, { inicio: "02:00", fim: "06:00" }).ok, true);
    assert.equal(run(o, { inicio: "07:00", fim: "19:00" }).ok, false);
    assert.equal(run(o, { inicio: "18:00", fim: "07:00" }).ok, false);
});
test("janela diurna", () => {
    const o = { startTime: "07:00", endTime: "19:00" };
    assert.equal(run(o, { inicio: "07:00", fim: "19:00" }).ok, true);
    assert.equal(run(o, { inicio: "19:00", fim: "07:00" }).ok, false);
    assert.equal(run(o, { inicio: "08:00" }).ok, true);
    assert.equal(run(o, { inicio: "20:00" }).ok, false);
});
test("valor total mínimo", () => {
    const r = run({ minValue: 1500 }, { valor: 1200, valor_tipo: "total" });
    assert.equal(r.ok, false);
    assert.ok(r.reasons.includes("valor R$ 1.200 abaixo do mínimo R$ 1.500"));
    assert.equal(run({ minValue: 1500 }, { valor: 1500, valor_tipo: "total" }).ok, true);
});
test("valor por hora convertido para total e vice-versa", () => {
    assert.equal(run({ minValue: 1500 }, { valor: 130, valor_tipo: "hora", duracao_h: 12 }).ok, true); // 1560
    assert.equal(run({ minValue: 1500 }, { valor: 100, valor_tipo: "hora", duracao_h: 12 }).ok, false);
    assert.equal(run({ minValue: 100, valueType: "hora" }, { valor: 1200, valor_tipo: "total", inicio: "19:00", fim: "07:00" }).ok, true);
    assert.equal(run({ minValue: 120, valueType: "hora" }, { valor: 1200, valor_tipo: "total", duracao_h: 12 }).ok, false);
    assert.equal(run({ minValue: 100, valueType: "hora" }, { valor: 110, valor_tipo: "hora" }).ok, true);
});
test("dado desconhecido: requireAll reprova, senão passa com razão", () => {
    const pass = run({ minValue: 1500 }, {});
    assert.equal(pass.ok, true);
    assert.ok(pass.reasons.includes("valor não informado"));
    assert.equal(run({ minValue: 1500, requireAll: true }, {}).ok, false);
});
test("locais com acento e caixa", () => {
    assert.equal(run({ places: ["são lucas"] }, { local: "Hospital São Lucas" }).ok, true);
    assert.equal(run({ places: ["Sao Lucas"] }, { local: "hospital são lucas" }).ok, true);
    assert.equal(run({ places: ["santa casa"] }, { local: "Hospital São Lucas" }).ok, false);
    assert.equal(run({ places: ["Fortaleza"] }, { local: "Hospital X", cidade: "Fortaleza" }).ok, true);
});
test("local desconhecido cai no texto", () => {
    assert.equal(run({ places: ["santa casa"] }, {}, { text: "Plantão na SANTA CASA" }).ok, true);
    assert.equal(run({ places: ["santa casa"] }, {}, { text: "Plantão sábado" }).ok, true); // desconhecido, sem requireAll
    assert.equal(run({ places: ["santa casa"], requireAll: true }, {}, { text: "Plantão sábado" }).ok, false);
});
test("setores: termo curto só como palavra", () => {
    assert.equal(run({ sectors: ["PS"] }, { setor: "Pronto Socorro (PS)" }).ok, true);
    assert.equal(run({ sectors: ["ps"] }, { setor: "Pediatria" }).ok, false);
    assert.equal(run({ sectors: ["UTI"] }, { especialidade: "Intensivista UTI" }).ok, true);
    assert.equal(run({ sectors: ["cirurgico"] }, { setor: "Centro cirúrgico" }).ok, true);
});
test("matchAll: primeiro que bate vence e retorna todos", () => {
    const list = [obj({ id: 1, name: "a", minValue: 5000 }), obj({ id: 2, name: "b" }), obj({ id: 3, name: "c" })];
    const { winner, results } = matchAll(list, ext({ valor: 1000, valor_tipo: "total" }), {});
    assert.equal(winner.objectiveId, 2);
    assert.equal(results.length, 3);
    assert.deepEqual(results.map((r) => r.ok), [false, true, true]);
});
test("data que já passou reprova", () => {
    const r = run({}, { data: "2026-12-17" });
    assert.equal(r.ok, false);
    assert.ok(r.reasons.includes("data 17/12 já passou"));
    assert.equal(run({}, { data: "2026-12-18" }).ok, true);
});
test("overlaps: mesmo dia, virada de noite e sem horário", () => {
    const a = { data: "2026-12-19", inicio: "19:00", fim: "07:00" };
    assert.equal(overlaps(a, { data: "2026-12-19", inicio: "20:00", fim: "23:00" }), true);
    assert.equal(overlaps(a, { data: "2026-12-20", inicio: "05:00", fim: "10:00" }), true); // madrugada seguinte
    assert.equal(overlaps(a, { data: "2026-12-20", inicio: "07:00", fim: "19:00" }), false); // encosta, não sobrepõe
    assert.equal(overlaps(a, { data: "2026-12-19", inicio: "07:00", fim: "19:00" }), false);
    assert.equal(overlaps({ data: "2026-12-19", inicio: "07:00", fim: "19:00" }, { data: "2026-12-18", inicio: "19:00", fim: "08:00" }), true);
    assert.equal(overlaps(a, { data: "2026-12-19", inicio: null, fim: null }), false);
    assert.equal(overlaps(a, { data: null, inicio: "19:00", fim: "07:00" }), false);
});
