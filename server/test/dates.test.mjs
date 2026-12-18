import assert from "node:assert/strict";
import { test } from "node:test";
import { durationBetween, normalizeTime, parseTimeRange, parseTimes, resolveDate, weekdayOf } from "../src/pipeline/dates.mjs";

// 2026-12-18 é sexta-feira.
const NOW = new Date(2026, 11, 18, 10, 0);

test("hoje, amanhã e depois de amanhã", () => {
    assert.equal(resolveDate("plantão hoje", NOW), "2026-12-18");
    assert.equal(resolveDate("Amanhã à noite", NOW), "2026-12-19");
    assert.equal(resolveDate("depois de amanhã", NOW), "2026-12-20");
});
test("dia da semana: próxima ocorrência, incluindo hoje", () => {
    assert.equal(resolveDate("sábado 19h", NOW), "2026-12-19");
    assert.equal(resolveDate("sexta", NOW), "2026-12-18");
    assert.equal(resolveDate("quinta-feira", NOW), "2026-12-24");
    assert.equal(resolveDate("terça", NOW), "2026-12-22");
});
test("dd/mm usa o ano atual ou o próximo se já passou muito", () => {
    assert.equal(resolveDate("dia 25/12", NOW), "2026-12-25");
    assert.equal(resolveDate("dia 10/12", NOW), "2026-12-10");
    assert.equal(resolveDate("dia 05/01", NOW), "2027-01-05");
    assert.equal(resolveDate("dia 05/06", NOW), "2027-06-05");
});
test("dd/mm/aa e dd/mm/aaaa", () => {
    assert.equal(resolveDate("12/03/27", NOW), "2027-03-12");
    assert.equal(resolveDate("12/03/2028", NOW), "2028-03-12");
});
test("data inválida ou ausente", () => {
    assert.equal(resolveDate("31/02", NOW), null);
    assert.equal(resolveDate("bom dia", NOW), null);
});
test("faixas de horas", () => {
    assert.deepEqual(parseTimeRange("das 7h às 19h"), { inicio: "07:00", fim: "19:00" });
    assert.deepEqual(parseTimeRange("19:00 - 07:00"), { inicio: "19:00", fim: "07:00" });
    assert.deepEqual(parseTimeRange("19h30 as 07h"), { inicio: "19:30", fim: "07:00" });
    assert.deepEqual(parseTimeRange("19-07"), { inicio: "19:00", fim: "07:00" });
    assert.equal(parseTimeRange("R$ 1500 a 2000"), null);
});
test("horas soltas", () => {
    assert.deepEqual(parseTimes("às 19h e 07:30"), ["19:00", "07:30"]);
});
test("duração atravessando a noite", () => {
    assert.equal(durationBetween("19:00", "07:00"), 12);
    assert.equal(durationBetween("07:00", "19:00"), 12);
    assert.equal(durationBetween("07:00", "07:00"), 24);
    assert.equal(durationBetween(null, "07:00"), null);
});
test("normalizeTime e weekdayOf", () => {
    assert.equal(normalizeTime("7:5"), null);
    assert.equal(normalizeTime("7:05"), "07:05");
    assert.equal(normalizeTime("25:00"), null);
    assert.equal(weekdayOf("2026-12-19"), 6);
});
test("'dia N' sem barra: mês atual ou próximo", () => {
    assert.equal(resolveDate("plantão dia 22", NOW), "2026-12-22");
    assert.equal(resolveDate("plantão dia 18", NOW), "2026-12-18");
    assert.equal(resolveDate("plantão dia 5", NOW), "2027-01-05");
    assert.equal(resolveDate("plantão dia 31", new Date(2026, 3, 10)), "2026-05-31"); // abril não tem 31
    assert.equal(resolveDate("dia 22/12", NOW), "2026-12-22");
});
test("faixa de horas sem h: com das/de ou h no fim", () => {
    assert.deepEqual(parseTimeRange("das 7 às 19"), { inicio: "07:00", fim: "19:00" });
    assert.deepEqual(parseTimeRange("de 7 a 19"), { inicio: "07:00", fim: "19:00" });
    assert.deepEqual(parseTimeRange("das 19 as 7"), { inicio: "19:00", fim: "07:00" });
    assert.deepEqual(parseTimeRange("7 as 19h"), { inicio: "07:00", fim: "19:00" });
    assert.deepEqual(parseTimeRange("19-07"), { inicio: "19:00", fim: "07:00" });
});
test("faixa de horas sem h: não confunde dias nem valores", () => {
    assert.equal(parseTimeRange("dia 22 a 25"), null);
    assert.equal(parseTimeRange("de 22 a 25 de dezembro"), null);
    assert.equal(parseTimeRange("paga de 8 a 10 mil"), null);
    assert.equal(parseTimeRange("plantão 7 as 19"), null);
});
