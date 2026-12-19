import assert from "node:assert/strict";
import { test } from "node:test";
import { bareJid, detectContact, formatPhone, phoneVariants } from "../src/pipeline/contact.mjs";

const num = (phone) => ({ kind: "numero", phone });

test("detectContact: pv, privado e inbox", () => {
    assert.deepEqual(detectContact("Plantão UTI 22/12 19h às 07h. Interessados chamar no pv"), { kind: "pv" });
    assert.deepEqual(detectContact("Plantão PS, quem tiver interesse chama no privado"), { kind: "pv" });
    assert.deepEqual(detectContact("Plantão HU sábado, me chama inbox"), { kind: "pv" });
});
test("detectContact: número com DDD perto de uma palavra de contato", () => {
    assert.deepEqual(detectContact("Plantão PS sábado mande mensagem nesse numero (91) 98888-7777"), num("5591988887777"));
    assert.deepEqual(detectContact("Plantão HU 22/12 contato 91988887777"), num("5591988887777"));
    assert.deepEqual(detectContact("Plantão HU, whats +55 91 9 8888 7777"), num("5591988887777"));
    assert.deepEqual(detectContact("Plantão fixo, falar com Ana 11 3333-4444"), num("551133334444"));
    assert.deepEqual(detectContact("Plantão HU wa.me/5591988887777"), num("5591988887777"));
});
test("detectContact: número também ganha de pv", () => {
    assert.deepEqual(detectContact("Plantão UTI, chama no pv ou no zap 91 98888-7777"), num("5591988887777"));
});
test("detectContact: sem pedido de contato ou telefone solto = null", () => {
    assert.equal(detectContact("Plantão UTI 22/12 19h às 07h R$ 1.500"), null);
    assert.equal(detectContact("Plantão 11 3333 4444 hospital"), null);
    assert.equal(detectContact("Plantão UTI 22/12 19h às 07h R$ 1.500 tel recepção 3222-1111"), null);
    assert.equal(detectContact("Plantão dia 22/12/2026 R$ 1.500, chamar no grupo"), null);
});
test("formatPhone, phoneVariants e bareJid", () => {
    assert.equal(formatPhone("5591988887777"), "(91) 98888-7777");
    assert.equal(formatPhone("551133334444"), "(11) 3333-4444");
    assert.deepEqual(phoneVariants("5591988887777"), ["5591988887777", "559188887777"]);
    assert.deepEqual(phoneVariants("559188887777"), ["559188887777", "5591988887777"]);
    assert.deepEqual(phoneVariants("551133334444"), ["551133334444"]);
    assert.equal(bareJid("5591988887777:12@s.whatsapp.net"), "5591988887777@s.whatsapp.net");
    assert.equal(bareJid("123@lid"), "123@lid");
});
