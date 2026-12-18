import assert from "node:assert/strict";
import { test } from "node:test";
import { splitOffers } from "../src/pipeline/split.mjs";

test("uma data só não divide", () => {
    const t = "Plantão UTI\nDia 22\n7h às 19h\nR$ 1500";
    assert.deepEqual(splitOffers(t), [t]);
});
test("duas linhas com data viram dois blocos, com o cabeçalho em cada um", () => {
    const t = "Plantões UTI HU, R$ 1500\nDia 22 7h às 19h\nDia 23 19h às 07h\nobs: levar crachá";
    assert.deepEqual(splitOffers(t), [
        "Plantões UTI HU, R$ 1500\nDia 22 7h às 19h",
        "Plantões UTI HU, R$ 1500\nDia 23 19h às 07h\nobs: levar crachá",
    ]);
});
test("linhas sem data seguem o bloco; dia da semana e dd/mm contam", () => {
    const t = "Sábado SD\nR$ 1200\nDomingo SN\nR$ 1400";
    assert.deepEqual(splitOffers(t), ["Sábado SD\nR$ 1200", "Domingo SN\nR$ 1400"]);
    assert.equal(splitOffers("12/01 SD\n13/01 SN").length, 2);
});
test("'pagamento dia 30' não é data de plantão", () => {
    const t = "Plantão UTI sábado\nvalor R$ 1500\npagamento dia 30";
    assert.deepEqual(splitOffers(t), [t]);
});
