// SQLite (better-sqlite3): migração inline e repositórios no formato do contrato (docs/api.md).
import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { findModel } from "./ai/models.mjs";

export const DEFAULT_SETTINGS = { active: false, mode: "auto", reply: "Eu pego", delayMs: 0, model: "qwen3.5-0.8b", speed: "rapido", turbo: false, maxPerHour: 6, privado: true, onboarded: false };

const SCHEMA = `
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS objectives (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  weekdays TEXT NOT NULL DEFAULT '[]',
  start_time TEXT,
  end_time TEXT,
  min_value REAL,
  value_type TEXT NOT NULL DEFAULT 'total',
  places TEXT NOT NULL DEFAULT '[]',
  sectors TEXT NOT NULL DEFAULT '[]',
  groups TEXT NOT NULL DEFAULT '[]',
  require_all INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS groups (jid TEXT PRIMARY KEY, name TEXT NOT NULL DEFAULT '', monitored INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS proposals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  received_at TEXT NOT NULL,
  group_jid TEXT NOT NULL,
  group_name TEXT NOT NULL DEFAULT '',
  sender TEXT NOT NULL DEFAULT '',
  text TEXT NOT NULL,
  extraction TEXT NOT NULL,
  source TEXT NOT NULL,
  date TEXT,
  status TEXT NOT NULL,
  objective_id INTEGER,
  reasons TEXT NOT NULL DEFAULT '[]',
  replied_at TEXT,
  wa_raw TEXT,
  text_hash TEXT
);
CREATE INDEX IF NOT EXISTS proposals_date ON proposals(date);
CREATE INDEX IF NOT EXISTS proposals_received ON proposals(received_at);
CREATE TABLE IF NOT EXISTS model_bench (
  model TEXT PRIMARY KEY,
  avg_ms REAL NOT NULL,
  p90_ms REAL NOT NULL,
  ok INTEGER NOT NULL,
  total INTEGER NOT NULL,
  accuracy REAL NOT NULL,
  backend TEXT,
  turbo INTEGER NOT NULL DEFAULT 0,
  measured_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS proposals_hash ON proposals(text_hash, replied_at);
`;

const json = (v) => JSON.stringify(v ?? null);
const parse = (s, fallback) => {
    try {
        return JSON.parse(s) ?? fallback;
    } catch {
        return fallback;
    }
};

const toObjective = (r) => ({
    id: r.id,
    name: r.name,
    enabled: !!r.enabled,
    weekdays: parse(r.weekdays, []),
    startTime: r.start_time,
    endTime: r.end_time,
    minValue: r.min_value,
    valueType: r.value_type,
    places: parse(r.places, []),
    sectors: parse(r.sectors, []),
    groups: parse(r.groups, []),
    requireAll: !!r.require_all,
});

const toGroup = (r) => ({ jid: r.jid, name: r.name, monitored: !!r.monitored });

const toProposal = (r) => ({
    id: r.id,
    receivedAt: r.received_at,
    groupJid: r.group_jid,
    groupName: r.group_name,
    sender: r.sender,
    text: r.text,
    extraction: parse(r.extraction, {}),
    source: r.source,
    date: r.date,
    status: r.status,
    objectiveId: r.objective_id,
    reasons: parse(r.reasons, []),
    repliedAt: r.replied_at,
});

const objectiveParams = (o) => ({
    name: o.name,
    enabled: o.enabled ? 1 : 0,
    weekdays: json(o.weekdays ?? []),
    start_time: o.startTime ?? null,
    end_time: o.endTime ?? null,
    min_value: o.minValue ?? null,
    value_type: o.valueType === "hora" ? "hora" : "total",
    places: json(o.places ?? []),
    sectors: json(o.sectors ?? []),
    groups: json(o.groups ?? []),
    require_all: o.requireAll ? 1 : 0,
});

/** Abre o banco e devolve os repositórios. `file` pode ser ":memory:". */
export function openDb(file) {
    if (file !== ":memory:") fs.mkdirSync(path.dirname(file), { recursive: true });
    const db = new Database(file);
    db.pragma("journal_mode = WAL");
    db.exec(SCHEMA);

    const settings = {
        get() {
            const out = { ...DEFAULT_SETTINGS };
            const stored = {};
            for (const r of db.prepare("SELECT key, value FROM settings").all()) {
                stored[r.key] = r.value;
                if (r.key in out) out[r.key] = parse(r.value, out[r.key]);
            }
            // Migração: o antigo fastPath=false vira o modo "cuidadoso".
            if (!("speed" in stored) && "fastPath" in stored && parse(stored.fastPath, true) === false) out.speed = "cuidadoso";
            // Migração: quem já usa o app (objetivo ou grupo monitorado) não vê o assistente de início.
            if (!("onboarded" in stored)) {
                const used = db.prepare("SELECT 1 FROM objectives LIMIT 1").get() || db.prepare("SELECT 1 FROM groups WHERE monitored = 1 LIMIT 1").get();
                if (used) out.onboarded = true;
            }
            // Modelo gravado que saiu do catálogo volta pro padrão.
            if (!findModel(out.model)) out.model = DEFAULT_SETTINGS.model;
            return out;
        },
        update(patch) {
            const put = db.prepare("INSERT INTO settings(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value");
            for (const k of Object.keys(DEFAULT_SETTINGS)) if (k in patch) put.run(k, json(patch[k]));
            return settings.get();
        },
    };

    const objectives = {
        list: () => db.prepare("SELECT * FROM objectives ORDER BY id").all().map(toObjective),
        get: (id) => {
            const r = db.prepare("SELECT * FROM objectives WHERE id = ?").get(id);
            return r ? toObjective(r) : null;
        },
        create(o) {
            const p = objectiveParams(o);
            const info = db
                .prepare(`INSERT INTO objectives(name, enabled, weekdays, start_time, end_time, min_value, value_type, places, sectors, groups, require_all)
                VALUES(@name, @enabled, @weekdays, @start_time, @end_time, @min_value, @value_type, @places, @sectors, @groups, @require_all)`)
                .run(p);
            return objectives.get(Number(info.lastInsertRowid));
        },
        update(id, o) {
            const info = db
                .prepare(`UPDATE objectives SET name=@name, enabled=@enabled, weekdays=@weekdays, start_time=@start_time, end_time=@end_time,
                min_value=@min_value, value_type=@value_type, places=@places, sectors=@sectors, groups=@groups, require_all=@require_all WHERE id=@id`)
                .run({ ...objectiveParams(o), id });
            return info.changes ? objectives.get(id) : null;
        },
        remove: (id) => db.prepare("DELETE FROM objectives WHERE id = ?").run(id).changes > 0,
    };

    const groups = {
        list: () => db.prepare("SELECT * FROM groups ORDER BY name COLLATE NOCASE, jid").all().map(toGroup),
        get: (jid) => {
            const r = db.prepare("SELECT * FROM groups WHERE jid = ?").get(jid);
            return r ? toGroup(r) : null;
        },
        /** Novo entra não monitorado; existente só atualiza o nome (se veio). */
        upsert(jid, name) {
            db.prepare(
                `INSERT INTO groups(jid, name, monitored) VALUES(?, ?, 0)
                 ON CONFLICT(jid) DO UPDATE SET name = CASE WHEN excluded.name <> '' THEN excluded.name ELSE groups.name END`,
            ).run(jid, name ?? "");
        },
        setMonitored(jid, monitored) {
            return db.prepare("UPDATE groups SET monitored = ? WHERE jid = ?").run(monitored ? 1 : 0, jid).changes ? groups.get(jid) : null;
        },
    };

    const proposals = {
        get: (id) => {
            const r = db.prepare("SELECT * FROM proposals WHERE id = ?").get(id);
            return r ? toProposal(r) : null;
        },
        /** wa_raw como texto (JSON de key+message, serializado por quem grava) pra citar depois. */
        waRaw: (id) => db.prepare("SELECT wa_raw FROM proposals WHERE id = ?").get(id)?.wa_raw ?? null,
        insert(p) {
            const info = db
                .prepare(`INSERT INTO proposals(received_at, group_jid, group_name, sender, text, extraction, source, date, status, objective_id, reasons, replied_at, wa_raw, text_hash)
                VALUES(@received_at, @group_jid, @group_name, @sender, @text, @extraction, @source, @date, @status, @objective_id, @reasons, @replied_at, @wa_raw, @text_hash)`)
                .run({
                    received_at: p.receivedAt,
                    group_jid: p.groupJid,
                    group_name: p.groupName ?? "",
                    sender: p.sender ?? "",
                    text: p.text,
                    extraction: json(p.extraction),
                    source: p.source,
                    date: p.date ?? null,
                    status: p.status,
                    objective_id: p.objectiveId ?? null,
                    reasons: json(p.reasons ?? []),
                    replied_at: p.repliedAt ?? null,
                    wa_raw: p.waRaw ?? null,
                    text_hash: p.textHash ?? null,
                });
            return proposals.get(Number(info.lastInsertRowid));
        },
        setStatus(id, { status, reasons, repliedAt }) {
            db.prepare("UPDATE proposals SET status = ?, reasons = COALESCE(?, reasons), replied_at = COALESCE(?, replied_at) WHERE id = ?").run(
                status,
                reasons ? json(reasons) : null,
                repliedAt ?? null,
                id,
            );
            return proposals.get(id);
        },
        /** Troca a extração (ex.: regras -> IA); `date` acompanha. */
        updateExtraction(id, extraction, source) {
            db.prepare("UPDATE proposals SET extraction = ?, source = ?, date = ? WHERE id = ?").run(json(extraction), source, extraction?.data ?? null, id);
            return proposals.get(id);
        },
        /** Troca só as razões (ex.: conferência da IA depois da resposta). */
        setReasons(id, reasons) {
            db.prepare("UPDATE proposals SET reasons = ? WHERE id = ?").run(json(reasons), id);
            return proposals.get(id);
        },
        /** As N mais recentes por received_at. */
        latest: (limit) => db.prepare("SELECT * FROM proposals ORDER BY received_at DESC, id DESC LIMIT ?").all(limit).map(toProposal),
        /** Respondidas com `date` entre from e to (YYYY-MM-DD, inclusive). */
        repliedBetween: (from, to) =>
            db.prepare("SELECT * FROM proposals WHERE status = 'respondida' AND date >= ? AND date <= ? ORDER BY id").all(from, to).map(toProposal),
        /** Quantas respostas enviadas desde `sinceIso`. */
        countRepliedSince: (sinceIso) => db.prepare("SELECT COUNT(*) AS n FROM proposals WHERE status = 'respondida' AND replied_at >= ?").get(sinceIso).n,
        /** Por `date` (ou dia de received_at se nulo), mais recentes primeiro. from/to = YYYY-MM-DD. */
        range(from, to) {
            const day = "COALESCE(date, substr(received_at, 1, 10))";
            const where = [];
            const args = [];
            if (from) (where.push(`${day} >= ?`), args.push(from));
            if (to) (where.push(`${day} <= ?`), args.push(to));
            const sql = `SELECT * FROM proposals ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY received_at DESC, id DESC`;
            return db.prepare(sql).all(...args).map(toProposal);
        },
        /** Já respondida com este texto desde `sinceIso`? */
        repliedSince: (hash, sinceIso) =>
            !!db.prepare("SELECT 1 FROM proposals WHERE text_hash = ? AND replied_at IS NOT NULL AND replied_at >= ? LIMIT 1").get(hash, sinceIso),
    };

    const toBench = (r) => ({
        avgMs: r.avg_ms,
        p90Ms: r.p90_ms,
        ok: r.ok,
        total: r.total,
        accuracy: r.accuracy,
        backend: r.backend,
        turbo: !!r.turbo,
        measuredAt: r.measured_at,
    });

    /** Medições de velocidade/acerto por modelo. */
    const bench = {
        get: (id) => {
            const r = db.prepare("SELECT * FROM model_bench WHERE model = ?").get(id);
            return r ? toBench(r) : null;
        },
        all: () => Object.fromEntries(db.prepare("SELECT * FROM model_bench").all().map((r) => [r.model, toBench(r)])),
        save(id, r) {
            db.prepare(
                `INSERT INTO model_bench(model, avg_ms, p90_ms, ok, total, accuracy, backend, turbo, measured_at)
                 VALUES(@model, @avg_ms, @p90_ms, @ok, @total, @accuracy, @backend, @turbo, @measured_at)
                 ON CONFLICT(model) DO UPDATE SET avg_ms=excluded.avg_ms, p90_ms=excluded.p90_ms, ok=excluded.ok, total=excluded.total,
                   accuracy=excluded.accuracy, backend=excluded.backend, turbo=excluded.turbo, measured_at=excluded.measured_at`,
            ).run({
                model: id,
                avg_ms: r.avgMs,
                p90_ms: r.p90Ms,
                ok: r.ok,
                total: r.total,
                accuracy: r.accuracy,
                backend: r.backend ?? null,
                turbo: r.turbo ? 1 : 0,
                measured_at: r.measuredAt ?? new Date().toISOString(),
            });
            return bench.get(id);
        },
        remove: (id) => db.prepare("DELETE FROM model_bench WHERE model = ?").run(id).changes > 0,
    };

    return { settings, objectives, groups, proposals, bench, close: () => db.close() };
}
