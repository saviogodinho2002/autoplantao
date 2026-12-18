import assert from "node:assert/strict";
import { test } from "node:test";
import { openDb } from "../src/db.mjs";
import { events } from "../src/events.mjs";
import { createPipeline } from "../src/pipeline/pipeline.mjs";
import { buildServer } from "../src/server.mjs";

const quiet = { warn() {}, error() {}, info() {}, debug() {}, trace() {}, fatal() {}, child: () => quiet, level: "silent" };
const OFFER = "Plantão UTI amanhã 19h às 07h R$ 1.500";

async function setup({ wa = "connected", aiState = "absent" } = {}) {
    const db = openDb(":memory:");
    const manager = { status: () => ({ state: wa }), refreshGroups: async () => db.groups.list() };
    const engine = { isReady: () => aiState === "ready", status: () => ({ state: aiState, model: "x", backend: null }), setTurbo: async () => {}, use: async () => {} };
    const pipeline = createPipeline({ db, engine, send: async () => {}, decodeRaw: JSON.parse, log: quiet });
    const app = await buildServer({ db, engine, manager, pipeline, config: { origins: [], modelsDir: "/nao/existe" }, logger: quiet });
    const call = async (method, url, payload) => {
        const res = await app.inject({ method, url, payload });
        return { code: res.statusCode, body: res.json() };
    };
    return { db, app, call };
}
const objective = (over = {}) => ({ name: "tudo", enabled: true, ...over });

test("status: setup diz o que falta, na ordem", async () => {
    const { app, call, db } = await setup({ wa: "disconnected" });
    let s = (await call("GET", "/api/status")).body.setup;
    assert.deepEqual(s, { whatsapp: false, groups: 0, objectives: 0, ai: "absent", missing: ["whatsapp", "groups", "objective"], ready: false });
    db.groups.upsert("a@g.us", "A");
    db.groups.setMonitored("a@g.us", true);
    db.objectives.create({ name: "x", enabled: false });
    s = (await call("GET", "/api/status")).body.setup;
    assert.deepEqual([s.groups, s.objectives, s.missing], [1, 0, ["whatsapp", "objective"]]);
    await app.close();
});
test("status: setup pronto com WhatsApp, grupo e objetivo; ai segue o motor", async () => {
    const { app, call, db } = await setup({ aiState: "downloading" });
    db.groups.upsert("a@g.us", "A");
    db.groups.setMonitored("a@g.us", true);
    db.objectives.create({ name: "x", enabled: true });
    const s = (await call("GET", "/api/status")).body.setup;
    assert.deepEqual(s, { whatsapp: true, groups: 1, objectives: 1, ai: "downloading", missing: [], ready: true });
    await app.close();
});
test("ligar sem configurar dá 409 com a lista do que falta", async () => {
    const { app, call, db } = await setup({ wa: "disconnected" });
    const r = await call("PUT", "/api/settings", { active: true });
    assert.equal(r.code, 409);
    assert.equal(r.body.error, "Falta configurar antes de ligar: conectar o WhatsApp, escolher os grupos, criar um objetivo.");
    assert.deepEqual(r.body.missing, ["whatsapp", "groups", "objective"]);
    assert.equal(db.settings.get().active, false);
    assert.equal((await call("PUT", "/api/settings", { onboarded: true })).body.onboarded, true);
    assert.equal((await call("PUT", "/api/settings", { onboarded: "sim" })).code, 400);
    await app.close();
});
test("ligar com tudo pronto funciona e emite status", async () => {
    const { app, call, db } = await setup();
    db.groups.upsert("a@g.us", "A");
    db.groups.setMonitored("a@g.us", true);
    db.objectives.create({ name: "x", enabled: true });
    let emitted = 0;
    const on = () => (emitted += 1);
    events.on("status", on);
    assert.equal((await call("PUT", "/api/settings", { active: true })).body.active, true);
    events.off("status", on);
    assert.ok(emitted >= 1);
    await app.close();
});
test("grupos em lote: marca os que existem, ignora o resto e emite groups", async () => {
    const { app, call, db } = await setup();
    db.groups.upsert("a@g.us", "A");
    db.groups.upsert("b@g.us", "B");
    let seen = null;
    const on = (g) => (seen = g);
    events.on("groups", on);
    const r = await call("PUT", "/api/groups/monitor", { jids: ["a@g.us", "b@g.us", "nao@g.us"], monitored: true });
    events.off("groups", on);
    assert.equal(r.code, 200);
    assert.deepEqual(r.body.map((g) => g.monitored), [true, true]);
    assert.equal(seen.length, 2);
    assert.equal((await call("PUT", "/api/groups/monitor", { jids: ["a@g.us"], monitored: false })).body[0].monitored, false);
    assert.match((await call("PUT", "/api/groups/monitor", { jids: "a", monitored: true })).body.error, /grupos/);
    assert.equal((await call("PUT", "/api/groups/b%40g.us", { monitored: false })).body.monitored, false);
    await app.close();
});
test("mensagens de erro em português simples", async () => {
    const { app, call } = await setup();
    const err = async (method, url, payload) => (await call(method, url, payload)).body.error;
    assert.equal(await err("POST", "/api/objectives", objective({ minValue: -1 })), "O valor mínimo precisa ser um número maior ou igual a zero.");
    assert.equal(await err("POST", "/api/objectives", objective({ weekdays: [9] })), "Escolha dias da semana válidos.");
    assert.equal(await err("POST", "/api/objectives", objective({ startTime: "7h" })), "Horário inválido: use o formato 19:00.");
    assert.equal(await err("PUT", "/api/settings", { reply: " " }), "O texto da resposta não pode ficar vazio.");
    assert.equal(await err("POST", "/api/ai/test", { text: "" }), "Escreva uma mensagem para testar.");
    assert.equal(await err("POST", "/api/ai/download", { id: "zzz" }), "IA desconhecida.");
    assert.equal(await err("POST", "/api/ai/bench"), "Baixe uma IA antes de medir.");
    assert.equal(await err("DELETE", "/api/ai/models/qwen3.5-0.8b"), "Escolha outra IA antes de apagar esta.");
    await app.close();
});
test("teste de mensagem: veredito reply, notify e no", async () => {
    const { app, call, db } = await setup();
    const verdict = async (text = OFFER) => (await call("POST", "/api/ai/test", { text })).body.verdict;

    let v = await verdict();
    assert.deepEqual([v.kind, v.wouldReply, v.text], ["no", false, "Não responderia: você ainda não tem um objetivo ligado."]);

    db.objectives.create({ name: "caro", enabled: true, minValue: 5000 });
    v = await verdict();
    assert.equal(v.kind, "no");
    assert.equal(v.text, "Não responderia: o valor está abaixo do seu mínimo.");
    assert.ok(v.reasons.length > 0);

    db.objectives.create({ name: "tudo", enabled: true });
    v = await verdict();
    assert.deepEqual([v.kind, v.wouldReply], ["reply", true]);
    assert.equal(v.text, 'Responderia "Eu pego" na hora. (O app está pausado agora.)');
    db.settings.update({ active: true });
    assert.equal((await verdict()).text, 'Responderia "Eu pego" na hora.');

    db.settings.update({ mode: "notify" });
    v = await verdict();
    assert.deepEqual([v.kind, v.wouldReply, v.text], ["notify", false, "Avisaria você para pegar (modo Só avisar)."]);

    v = await verdict("bom dia grupo, tudo bem?");
    assert.equal(v.text, "Não responderia: não parece uma oferta de plantão.");
    assert.equal(db.proposals.latest(10).length, 0);
    await app.close();
});
