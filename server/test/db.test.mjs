import assert from "node:assert/strict";
import { test } from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { openDb } from "../src/db.mjs";
import { messageText } from "../src/whatsapp/messageText.mjs";

test("settings com padrões e atualização parcial", () => {
    const db = openDb(":memory:");
    assert.deepEqual(db.settings.get(), { active: false, mode: "auto", reply: "Eu pego", delayMs: 0, model: "qwen3.5-0.8b", speed: "rapido", turbo: false, maxPerHour: 6, privado: true, onboarded: false });
    assert.equal(db.settings.update({ active: true, delayMs: 500 }).active, true);
    assert.equal(db.settings.get().delayMs, 500);
});
test("objetivo ida e volta com booleans e arrays", () => {
    const db = openDb(":memory:");
    const o = db.objectives.create({ name: "x", enabled: true, weekdays: [6], startTime: "19:00", endTime: "07:00", minValue: 1500, valueType: "hora", places: ["a"], sectors: [], groups: [], requireAll: true });
    assert.equal(o.requireAll, true);
    assert.deepEqual(o.weekdays, [6]);
    assert.equal(db.objectives.update(o.id, { ...o, enabled: false }).enabled, false);
    assert.equal(db.objectives.remove(o.id), true);
});
test("grupos novos entram sem monitorar e mantêm o monitoramento", () => {
    const db = openDb(":memory:");
    db.groups.upsert("a@g.us", "A");
    assert.equal(db.groups.get("a@g.us").monitored, false);
    db.groups.setMonitored("a@g.us", true);
    db.groups.upsert("a@g.us", "A2");
    assert.deepEqual(db.groups.get("a@g.us"), { jid: "a@g.us", name: "A2", monitored: true });
});
test("texto de mensagem desembrulha efêmera", () => {
    assert.equal(messageText({ ephemeralMessage: { message: { extendedTextMessage: { text: "oi" } } } }), "oi");
    assert.equal(messageText({ imageMessage: { caption: "legenda" } }), "legenda");
    assert.equal(messageText({ stickerMessage: {} }), "");
});
test("migração: fastPath=false antigo vira speed cuidadoso", () => {
    const db = openDb(":memory:");
    assert.equal(db.settings.get().speed, "rapido");
    db.settings.update({ fastPath: false }); // chave fora do contrato: ignorada pelo update
    assert.equal(db.settings.get().speed, "rapido");
    openDbWithRaw((raw) => raw.prepare("INSERT INTO settings(key, value) VALUES('fastPath', 'false')").run(), (d) => assert.equal(d.settings.get().speed, "cuidadoso"));
    openDbWithRaw((raw) => raw.prepare("INSERT INTO settings(key, value) VALUES('fastPath', 'true')").run(), (d) => assert.equal(d.settings.get().speed, "rapido"));
    openDbWithRaw(
        (raw) => raw.prepare("INSERT INTO settings(key, value) VALUES('fastPath', 'false'), ('speed', '\"relampago\"')").run(),
        (d) => assert.equal(d.settings.get().speed, "relampago"),
    );
});
test("migração: onboarded vira true se já há objetivo ou grupo monitorado", () => {
    assert.equal(openDb(":memory:").settings.get().onboarded, false);
    openDbWithRaw((raw) => raw.prepare("INSERT INTO objectives(name) VALUES('x')").run(), (d) => assert.equal(d.settings.get().onboarded, true));
    openDbWithRaw((raw) => raw.prepare("INSERT INTO groups(jid, name, monitored) VALUES('a@g.us', 'A', 1)").run(), (d) => assert.equal(d.settings.get().onboarded, true));
    openDbWithRaw((raw) => raw.prepare("INSERT INTO groups(jid, name, monitored) VALUES('a@g.us', 'A', 0)").run(), (d) => assert.equal(d.settings.get().onboarded, false));
    // Chave já gravada manda mais que a migração.
    openDbWithRaw(
        (raw) => raw.prepare("INSERT INTO objectives(name) VALUES('x')").run() && raw.prepare("INSERT INTO settings(key, value) VALUES('onboarded', 'false')").run(),
        (d) => assert.equal(d.settings.get().onboarded, false),
    );
});
test("modelo gravado fora do catálogo cai no padrão", () => {
    openDbWithRaw((raw) => raw.prepare("INSERT INTO settings(key, value) VALUES('model', '\"gemma4-e2b\"')").run(), (d) => assert.equal(d.settings.get().model, "qwen3.5-0.8b"));
    openDbWithRaw((raw) => raw.prepare("INSERT INTO settings(key, value) VALUES('model', '\"qwen3.5-2b\"')").run(), (d) => assert.equal(d.settings.get().model, "qwen3.5-2b"));
});
test("bench: salva, lê e remove medição", () => {
    const db = openDb(":memory:");
    assert.equal(db.bench.get("x"), null);
    db.bench.save("x", { avgMs: 800, p90Ms: 1200, ok: 40, total: 50, accuracy: 0.8, backend: "cpu", turbo: true, measuredAt: "2026-12-18T10:00:00.000Z" });
    db.bench.save("x", { avgMs: 700, p90Ms: 1100, ok: 45, total: 50, accuracy: 0.9, backend: "cpu", turbo: false, measuredAt: "2026-12-18T11:00:00.000Z" });
    assert.deepEqual(db.bench.all(), { x: { avgMs: 700, p90Ms: 1100, ok: 45, total: 50, accuracy: 0.9, backend: "cpu", turbo: false, measuredAt: "2026-12-18T11:00:00.000Z" } });
    assert.equal(db.bench.remove("x"), true);
    assert.deepEqual(db.bench.all(), {});
});

/** Cria um arquivo de banco, deixa `seed` mexer direto nas tabelas e confere pelo openDb. */
function openDbWithRaw(seed, check) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ap-db-"));
    const file = path.join(dir, "t.db");
    openDb(file).close();
    const raw = new Database(file);
    seed(raw);
    raw.close();
    const db = openDb(file);
    try {
        check(db);
    } finally {
        db.close();
        fs.rmSync(dir, { recursive: true, force: true });
    }
}
