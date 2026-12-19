import assert from "node:assert/strict";
import { test } from "node:test";
import { openDb } from "../src/db.mjs";
import { createPipeline, renderPrivateReply, renderReply } from "../src/pipeline/pipeline.mjs";

const NOW = new Date(2026, 11, 18, 10, 0); // sexta
const flush = () => new Promise((resolve) => setImmediate(resolve));
const quiet = { warn() {}, error() {} };
const OFFER = "Plantão UTI sábado 19h às 07h R$ 1.500"; // 19/12

function setup({ settings = {}, engine = { isReady: () => false }, objective = {}, resolvePhone } = {}) {
    const db = openDb(":memory:");
    db.settings.update({ active: true, mode: "auto", ...settings });
    db.objectives.create({ name: "tudo", enabled: true, weekdays: [], valueType: "total", places: [], sectors: [], groups: [], requireAll: false, ...objective });
    const calls = [];
    const pipeline = createPipeline({
        db,
        engine,
        send: async (jid, text, quoted) => calls.push({ jid, text, quoted }),
        decodeRaw: JSON.parse,
        resolvePhone,
        log: quiet,
        now: () => NOW,
        wait: async () => {},
    });
    const post = async (text, over = {}) => {
        const p = await pipeline.handle({ groupJid: "a@g.us", groupName: "A", sender: "Fulano", text, raw: null, ...over });
        await flush();
        return p && db.proposals.get(p.id);
    };
    return { db, pipeline, calls, post };
}

test("auto: bate com o objetivo e responde uma vez", async () => {
    const { calls, post } = setup();
    const p = await post(OFFER);
    assert.equal(p.status, "respondida");
    assert.equal(p.source, "regex");
    assert.equal(p.date, "2026-12-19");
    assert.deepEqual(calls.map((c) => [c.jid, c.text]), [["a@g.us", "Eu pego"]]);
});
test("notify: fica pendente e não envia", async () => {
    const { calls, post } = setup({ settings: { mode: "notify" } });
    assert.equal((await post(OFFER)).status, "pendente");
    assert.equal(calls.length, 0);
});
test("pausado (active false): pendente, sem envio", async () => {
    const { calls, post } = setup({ settings: { active: false } });
    assert.equal((await post(OFFER)).status, "pendente");
    assert.equal(calls.length, 0);
});
test("não bate com o objetivo: incompatível; não proposta: ignora", async () => {
    const { calls, post } = setup({ objective: { minValue: 5000 } });
    assert.equal((await post(OFFER)).status, "incompativel");
    assert.equal(await post("bom dia grupo, tudo bem com vocês?"), null);
    assert.equal(await post("eu pego"), null);
    assert.equal(calls.length, 0);
});
test("data que já passou não responde", async () => {
    const { calls, post } = setup();
    const p = await post("Plantão UTI ontem 17/12 19h às 07h R$ 1.500");
    assert.equal(p.status, "incompativel");
    assert.ok(p.reasons.includes("data 17/12 já passou"));
    assert.equal(calls.length, 0);
});
test("dedupe: mesmo texto em outro grupo não responde de novo", async () => {
    const { calls, post } = setup();
    await post(OFFER);
    const second = await post(OFFER, { groupJid: "b@g.us" });
    assert.equal(second.status, "pendente");
    assert.ok(second.reasons.includes("já respondida em outro grupo"));
    assert.equal(calls.length, 1);
});
test("maxPerHour: passou do limite fica pendente com razão", async () => {
    const { calls, post } = setup({ settings: { maxPerHour: 1 } });
    assert.equal((await post(OFFER)).status, "respondida");
    const second = await post("Plantão PS domingo 7h às 19h R$ 1.300");
    assert.equal(second.status, "pendente");
    assert.ok(second.reasons.includes("limite de 1 respostas por hora atingido"));
    assert.equal(calls.length, 1);
});
test("maxPerHour 0 = sem limite", async () => {
    const { calls, post } = setup({ settings: { maxPerHour: 0 } });
    await post(OFFER);
    await post("Plantão PS domingo 7h às 19h R$ 1.300");
    await post("Plantão UPA segunda 7h às 19h R$ 1.300");
    assert.equal(calls.length, 3);
});
test("conflito de agenda: não responde e explica", async () => {
    const { calls, post } = setup();
    assert.equal((await post(OFFER)).status, "respondida"); // 19/12 19:00 -> 20/12 07:00
    const clash = await post("Plantão PS domingo 2h às 6h R$ 900");
    assert.equal(clash.status, "pendente");
    assert.ok(clash.reasons.includes("conflita com plantão de 19/12 19:00–07:00"));
    const ok = await post("Plantão PS domingo 7h às 19h R$ 1.300");
    assert.equal(ok.status, "respondida");
    assert.equal(calls.length, 2);
});
const AI_OK = { eh_proposta: true, confianca: 0.9, data: "2026-12-19", inicio: "19:00", fim: "07:00", duracao_h: 12, valor: 1500, valor_tipo: "total", local: null, cidade: null, setor: "UTI", especialidade: null, obs: null };
const AI_NO = { ...AI_OK, eh_proposta: false };

/** Engine falso: registra cada extract (texto + opções) e devolve `answer`. */
function fakeEngine(answer, log) {
    return { isReady: () => true, extract: async (text, at, opts) => (log.push({ text, opts, replies: null }), answer) };
}

test("rapido: responde pelas regras e a IA atualiza a extração sem reenviar (esquema curto)", async () => {
    const log = [];
    const { db, calls, post } = setup({ engine: fakeEngine(AI_OK, log) });
    const p = await post(OFFER);
    assert.equal(log.length, 1);
    assert.deepEqual(log[0].opts, { short: true });
    assert.equal(p.status, "respondida");
    assert.equal(p.source, "ia");
    assert.equal(calls.length, 1);
    assert.equal(db.proposals.range(null, null).length, 1);
});
test("cuidadoso: chama a IA antes de gravar e responde", async () => {
    let sentBeforeExtract = null;
    let t;
    const engine = { isReady: () => true, extract: async () => ((sentBeforeExtract = t.calls.length), AI_OK) };
    t = setup({ settings: { speed: "cuidadoso" }, engine });
    const p = await t.post(OFFER);
    assert.equal(sentBeforeExtract, 0);
    assert.equal(p.source, "ia");
    assert.equal(t.calls.length, 1);
});
test("cuidadoso: IA diz que não é proposta e não há oferta clara, ignora", async () => {
    const { calls, post } = setup({ settings: { speed: "cuidadoso" }, engine: { isReady: () => true, extract: async () => AI_NO } });
    assert.equal(await post("Plantão UTI HU, alguém?"), null);
    assert.equal(calls.length, 0);
});
test("relampago: responde antes da IA; esquema curto na conferência", async () => {
    const events = [];
    const engine = { isReady: () => true, extract: async (text, at, opts) => (events.push(["extract", opts.short, calls.length]), AI_OK) };
    const { calls, post, db } = setup({ settings: { speed: "relampago" }, engine });
    const p = await post(OFFER);
    assert.deepEqual(events, [["extract", true, 1]]); // a resposta (1) já tinha saído quando a IA rodou
    assert.equal(p.status, "respondida");
    assert.equal(p.source, "ia");
    assert.ok(!p.reasons.some((r) => r.startsWith("conferência da IA")));
    assert.equal(db.proposals.range(null, null).length, 1);
});
test("relampago: IA diz que não é proposta, acrescenta a razão e emite a proposta", async () => {
    const log = [];
    const { calls, post, db } = setup({ settings: { speed: "relampago" }, engine: fakeEngine(AI_NO, log) });
    const seen = [];
    const onProposal = (p) => seen.push(p);
    const { events } = await import("../src/events.mjs");
    events.on("proposal", onProposal);
    // Sem "plantão/vaga/cobertura/SD/SN": as regras respondem, mas o "não" da IA vale como aviso.
    const p = await post("UTI HU sábado 19h às 07h R$ 1.500");
    events.off("proposal", onProposal);
    assert.equal(calls.length, 1); // nada é desfeito
    assert.equal(p.status, "respondida");
    assert.ok(p.reasons.includes("conferência da IA: pode não ser uma oferta de plantão"));
    assert.ok(seen.at(-1).reasons.includes("conferência da IA: pode não ser uma oferta de plantão"));
    assert.equal(db.proposals.range(null, null).length, 1);
});
test("relampago: oferta clara não vira alarme só porque a IA disse não", async () => {
    const { calls, post } = setup({ settings: { speed: "relampago" }, engine: fakeEngine(AI_NO, []) });
    const p = await post(OFFER);
    assert.equal(calls.length, 1);
    assert.ok(!p.reasons.some((r) => r.startsWith("conferência da IA")));
});
test("relampago: objetivo deixa de bater com a leitura da IA, razão explica", async () => {
    const text = "Plantão sábado 19h às 07h R$ 1.500 Beta";
    const engine = { isReady: () => true, extract: async () => ({ ...AI_OK, local: "Beta" }) };
    const { post, calls } = setup({ settings: { speed: "relampago" }, objective: { places: ["Hospital Alfa"] }, engine });
    const p = await post(text);
    assert.equal(p.status, "respondida");
    assert.equal(calls.length, 1);
    assert.ok(p.reasons.some((r) => r.startsWith("conferência da IA: ")), JSON.stringify(p.reasons));
});
test("relampago sem IA pronta: só regras, sem conferência", async () => {
    const { calls, post } = setup({ settings: { speed: "relampago" } });
    const p = await post(OFFER);
    assert.equal(p.source, "regex");
    assert.equal(calls.length, 1);
});
test("esquema completo quando as regras não têm valor", async () => {
    const log = [];
    const { post } = setup({ settings: { speed: "cuidadoso" }, engine: fakeEngine(AI_OK, log) });
    await post("Plantão UTI sábado 19h às 07h, quem pega?");
    assert.deepEqual(log[0].opts, { short: false });
});
test("fastPath sem valor: segue o caminho normal (IA antes de gravar)", async () => {
    const ai = { eh_proposta: false, confianca: 0.9, data: null, inicio: null, fim: null, duracao_h: null, valor: null, valor_tipo: null, local: null, cidade: null, setor: null, especialidade: null, obs: null };
    const { calls, post } = setup({ engine: { isReady: () => true, extract: async () => ai } });
    assert.equal(await post("Plantão UTI HU, alguém?"), null); // sem dia/hora/valor: vale o "não" da IA
    assert.equal(calls.length, 0);
});
test("várias ofertas: o primeiro bloco que bate vence, uma resposta só", async () => {
    const { calls, post } = setup({ objective: { weekdays: [3] } }); // quarta
    const p = await post("Plantões UTI HU, R$ 1500\nDia 22 7h às 19h\nDia 23 19h às 07h");
    assert.equal(p.status, "respondida");
    assert.equal(p.extraction.data, "2026-12-23");
    assert.ok(p.reasons.some((r) => r.startsWith("item 1: ")));
    assert.ok(p.reasons.some((r) => r.startsWith("item 2: ")));
    assert.equal(calls.length, 1);
});
test("várias ofertas sem nenhuma batendo: incompatível com a extração do primeiro", async () => {
    const { calls, post } = setup({ objective: { weekdays: [0] } });
    const p = await post("Plantões UTI HU, R$ 1500\nDia 22 7h às 19h\nDia 23 19h às 07h");
    assert.equal(p.status, "incompativel");
    assert.equal(p.extraction.data, "2026-12-22");
    assert.equal(calls.length, 0);
});
test("resposta usa variáveis da extração", async () => {
    const { calls, post } = setup({ settings: { reply: "Eu pego o de {data} {horario}" } });
    await post(OFFER);
    assert.equal(calls[0].text, "Eu pego o de 19/12 19:00–07:00");
});
test("simulação: marca respondida sem enviar", async () => {
    const { calls, post } = setup();
    const p = await post(OFFER, { simulate: true });
    assert.equal(p.status, "respondida");
    assert.ok(p.reasons.includes("simulação: nada foi enviado"));
    assert.equal(calls.length, 0);
});
test("renderReply: variáveis, vazio e espaços", () => {
    const x = { data: "2026-12-19", inicio: "19:00", fim: "07:00", local: "Hospital X" };
    assert.equal(renderReply("Eu pego! {data} {horario} {local}", x), "Eu pego! 19/12 19:00–07:00 Hospital X");
    assert.equal(renderReply("Eu pego {local} {data}", { data: "2026-12-19" }), "Eu pego 19/12");
    assert.equal(renderReply("Eu pego", x), "Eu pego");
});

test("um plantão por dia: já respondido no mesmo dia, sem sobrepor, não responde", async () => {
    const { calls, post } = setup();
    assert.equal((await post("Plantão PS sábado 7h às 13h R$ 800")).status, "respondida"); // 19/12
    const second = await post("Plantão UTI sábado 19h às 07h R$ 1.500");
    assert.equal(second.status, "pendente");
    assert.ok(second.reasons.includes("já tem plantão em 19/12 (07:00–13:00)"));
    assert.equal(calls.length, 1);
});
test("um plantão por dia: vale mesmo sem horário na oferta", async () => {
    const { calls, post } = setup();
    await post(OFFER);
    const second = await post("Plantão PS sábado 19/12 R$ 1.300");
    assert.equal(second.status, "pendente");
    assert.ok(second.reasons.some((r) => r.startsWith("já tem plantão em 19/12")));
    assert.equal(calls.length, 1);
});
test("várias ofertas: pula o bloco de dia ocupado e responde o livre", async () => {
    const { calls, post } = setup();
    await post("Plantão PS terça 22/12 7h às 13h R$ 800");
    const p = await post("Plantões UTI HU, R$ 1500\nDia 22 19h às 07h\nDia 23 19h às 07h");
    assert.equal(p.status, "respondida");
    assert.equal(p.extraction.data, "2026-12-23");
    assert.equal(calls.length, 2);
});

const RAW = JSON.stringify({ key: { remoteJid: "a@g.us", id: "X1", participant: "123456789:7@lid", participant_pn: "5591977776666@s.whatsapp.net" }, message: { conversation: "..." } });

test("privado: \"chama no pv\" manda direto pra quem postou, com plantão e grupo", async () => {
    const { calls, post } = setup();
    const p = await post(`${OFFER}. Interessados chamar no pv`, { raw: RAW, groupName: "Plantões BH" });
    assert.equal(p.status, "respondida");
    assert.equal(calls.length, 1);
    assert.equal(calls[0].jid, "5591977776666@s.whatsapp.net");
    assert.equal(calls[0].quoted, undefined);
    assert.equal(calls[0].text, "Eu pego o plantão de 19/12, 19:00–07:00, UTI, divulgado no grupo Plantões BH.");
    assert.ok(p.reasons.includes("respondido no privado: Fulano"));
});
test("privado: sem participant_pn usa o participant (lid) sem o aparelho", async () => {
    const raw = JSON.stringify({ key: { remoteJid: "a@g.us", id: "X2", participant: "123456789:7@lid" }, message: {} });
    const { calls, post } = setup();
    await post(`${OFFER}, chama no privado`, { raw });
    assert.equal(calls[0].jid, "123456789@lid");
});
test("privado: número na mensagem vai pro JID resolvido", async () => {
    const asked = [];
    const { calls, post } = setup({ resolvePhone: async (phone) => (asked.push(phone), "559188887777@s.whatsapp.net") });
    const p = await post(`${OFFER} mande mensagem nesse número (91) 98888-7777`, { raw: RAW });
    assert.deepEqual(asked, ["5591988887777"]);
    assert.equal(calls[0].jid, "559188887777@s.whatsapp.net");
    assert.equal(calls[0].quoted, undefined);
    assert.ok(p.reasons.includes("respondido no privado: (91) 98888-7777"));
});
test("privado: número sem WhatsApp responde no grupo citando", async () => {
    const { calls, post } = setup({ resolvePhone: async () => null });
    const p = await post(`${OFFER} contato 91 98888-7777`, { raw: RAW });
    assert.equal(calls[0].jid, "a@g.us");
    assert.equal(calls[0].text, "Eu pego");
    assert.equal(calls[0].quoted.key.id, "X1");
    assert.ok(p.reasons.includes("número (91) 98888-7777 sem WhatsApp, respondi no grupo"));
});
test("privado desligado: responde no grupo mesmo com pv", async () => {
    const { calls, post } = setup({ settings: { privado: false } });
    await post(`${OFFER}. Chama no pv`, { raw: RAW });
    assert.equal(calls[0].jid, "a@g.us");
    assert.equal(calls[0].text, "Eu pego");
});
test("privado na simulação: não resolve nem envia, só explica", async () => {
    const { calls, post } = setup({ resolvePhone: async () => assert.fail("não devia resolver") });
    const p = await post(`${OFFER} whats 91988887777`, { simulate: true });
    assert.equal(p.status, "respondida");
    assert.ok(p.reasons.includes("responderia no privado: (91) 98888-7777"));
    assert.equal(calls.length, 0);
});
test("renderPrivateReply: tira pontuação final e pula o que falta", () => {
    const x = { data: "2026-12-22", inicio: "19:00", fim: "07:00", local: "Hospital São Lucas", setor: "PS" };
    assert.equal(renderPrivateReply("Eu pego!", x, "Plantões BH"), "Eu pego o plantão de 22/12, 19:00–07:00, Hospital São Lucas (PS), divulgado no grupo Plantões BH.");
    assert.equal(renderPrivateReply("Eu pego", {}, "G"), "Eu pego o plantão, divulgado no grupo G.");
});
