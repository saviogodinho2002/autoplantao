import assert from "node:assert/strict";
import { test } from "node:test";
import { openDb } from "../src/db.mjs";
import { createManager, pickGroupMessage } from "../src/whatsapp/manager.mjs";

const GROUP = "123@g.us";
const setup = () => {
    const db = openDb(":memory:");
    db.groups.upsert(GROUP, "Plantões");
    db.groups.setMonitored(GROUP, true);
    db.groups.upsert("999@g.us", "Outro");
    return db;
};
const msg = (over = {}) => ({
    key: { remoteJid: GROUP, fromMe: false, participant: "5511999990000:3@s.whatsapp.net", id: "A1" },
    pushName: "Fulano",
    messageTimestamp: 1_800_000_000,
    message: { conversation: "Plantão UTI sábado" },
    ...over,
});

test("conversation de grupo monitorado vira mensagem do pipeline", () => {
    const r = pickGroupMessage(msg(), setup());
    assert.equal(r.groupJid, GROUP);
    assert.equal(r.groupName, "Plantões");
    assert.equal(r.sender, "Fulano");
    assert.equal(r.text, "Plantão UTI sábado");
    assert.equal(r.receivedAt, new Date(1_800_000_000_000).toISOString());
    assert.equal(JSON.parse(r.raw).key.id, "A1");
});
test("extendedTextMessage sem citação passa; com citação é ignorada", () => {
    const db = setup();
    assert.equal(pickGroupMessage(msg({ message: { extendedTextMessage: { text: "Plantão X" } } }), db).text, "Plantão X");
    const quoted = { extendedTextMessage: { text: "eu pego", contextInfo: { quotedMessage: { conversation: "Plantão" } } } };
    assert.equal(pickGroupMessage(msg({ message: quoted }), db), null);
    assert.equal(pickGroupMessage(msg({ message: { extendedTextMessage: { text: "ok", contextInfo: {} } } }), db).text, "ok");
});
test("sem nome, usa o número do participante", () => {
    assert.equal(pickGroupMessage(msg({ pushName: "" }), setup()).sender, "5511999990000");
});
test("minha, grupo não monitorado, chat privado e sem texto são ignorados", () => {
    const db = setup();
    assert.equal(pickGroupMessage(msg({ key: { remoteJid: GROUP, fromMe: true } }), db), null);
    assert.equal(pickGroupMessage(msg({ key: { remoteJid: "999@g.us", fromMe: false } }), db), null);
    assert.equal(pickGroupMessage(msg({ key: { remoteJid: "5511@s.whatsapp.net", fromMe: false } }), db), null);
    assert.equal(pickGroupMessage(msg({ key: { remoteJid: "777@g.us", fromMe: false } }), db), null);
    assert.equal(pickGroupMessage(msg({ message: { stickerMessage: {} } }), db), null);
});

test("deslogado pelo celular: disconnected com loggedOut até conectar de novo ou sair", async () => {
    let handlers = null;
    const open = (h) => {
        handlers = h;
        return { logout: async () => {}, close: async () => {} };
    };
    const manager = createManager({ db: setup(), authDir: "/tmp/ap-nao-existe", logger: {}, log: {}, onMessage() {}, open });
    assert.equal(manager.status().loggedOut, false);
    manager.connect();
    handlers.onState({ state: "connected", me: "5511999990000:1@s.whatsapp.net" });
    handlers.onState({ state: "disconnected", loggedOut: true });
    assert.equal(manager.status().state, "disconnected");
    assert.equal(manager.status().loggedOut, true);
    assert.equal(manager.status().qrExpired, false);
    manager.connect();
    assert.equal(manager.status().loggedOut, false);
    handlers.onState({ state: "disconnected", loggedOut: true });
    await manager.logout();
    assert.equal(manager.status().loggedOut, false);
});
