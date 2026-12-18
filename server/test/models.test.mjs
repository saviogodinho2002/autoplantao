import assert from "node:assert/strict";
import { test } from "node:test";
import { listModels, MODELS, pickRecommended } from "../src/ai/models.mjs";

const bench = (accuracy, avgMs) => ({ accuracy, avgMs, p90Ms: avgMs * 2, ok: 0, total: 0, backend: "cpu", turbo: false, measuredAt: "" });
const mk = (over) => MODELS.map((m) => ({ ...m, downloaded: false, fits: true, bench: null, ...(over[m.id] ?? {}) }));

test("catálogo: só os 3 modelos finais, ramMB segue sizeMB*1,2+400 arredondado a 100", () => {
    assert.deepEqual(MODELS.map((m) => m.id), ["lfm2.5-350m", "qwen3.5-0.8b", "qwen3.5-2b"]);
    assert.equal(MODELS.find((x) => x.id === "qwen3.5-2b").ramMB, 1900);
    assert.equal(MODELS.find((x) => x.id === "lfm2.5-350m").ramMB, 700);
    assert.deepEqual(MODELS.filter((m) => m.recommended).map((m) => m.id), ["qwen3.5-0.8b"]);
});
test("recomendado sem medição: o do catálogo se couber, senão o maior leve", () => {
    assert.equal(pickRecommended(mk({})), "qwen3.5-0.8b");
    assert.equal(pickRecommended(mk({ "qwen3.5-0.8b": { fits: false } })), "lfm2.5-350m");
});
test("recomendado com medição: maior acerto dentro de 2 s; empate vai pro mais rápido", () => {
    const list = mk({
        "qwen3.5-2b": { downloaded: true, bench: bench(0.95, 1500) },
        "qwen3.5-0.8b": { downloaded: true, bench: bench(0.95, 900) },
        "lfm2.5-350m": { downloaded: true, bench: bench(0.7, 200) },
    });
    assert.equal(pickRecommended(list), "qwen3.5-0.8b");
});
test("recomendado: nenhum dentro de 2 s, escolhe o mais rápido com acerto >= 90%", () => {
    const list = mk({ "qwen3.5-2b": { downloaded: true, bench: bench(0.92, 2600) }, "qwen3.5-0.8b": { downloaded: true, bench: bench(0.98, 5000) } });
    assert.equal(pickRecommended(list), "qwen3.5-2b");
});
test("listModels: um só recommendedHere e fits pela memória", () => {
    const out = listModels("/nao/existe", { bench: {}, system: { ramMB: 2500 } });
    assert.equal(out.filter((m) => m.recommendedHere).length, 1);
    assert.equal(out.find((m) => m.id === "qwen3.5-2b").fits, false); // 1900 > 60% de 2500
    assert.equal(out.find((m) => m.id === "lfm2.5-350m").fits, true);
    assert.equal(out.find((m) => m.id === "qwen3.5-2b").downloaded, false);
});
