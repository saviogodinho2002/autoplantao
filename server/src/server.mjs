// API HTTP (Fastify) conforme docs/api.md, com SSE em /api/events.
import { timingSafeEqual } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import Fastify from "fastify";
import { loadFixtures, runBench } from "./ai/bench.mjs";
import { listModels, findModel, modelPath } from "./ai/models.mjs";
import { events } from "./events.mjs";
import { matchAll } from "./pipeline/match.mjs";
import { buildVerdict } from "./pipeline/verdict.mjs";
import { looksLikeProposal } from "./pipeline/prefilter.mjs";
import { parseExport } from "./pipeline/whatsappExport.mjs";

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

const IMPORT_MAX_AI = 30;
const IMPORT_MAX_RULES = 500;

const LISTS = { places: "Os locais", sectors: "Os setores", groups: "Os grupos" };

const fail = (status, message) => Object.assign(new Error(message), { status });

/** Valida o corpo de um objetivo e devolve o objeto limpo (erro 400 em português). */
export function parseObjective(body) {
    if (!body || typeof body !== "object") throw fail(400, "Os dados enviados são inválidos.");
    const name = typeof body.name === "string" ? body.name.trim() : "";
    if (!name) throw fail(400, "O nome do objetivo é obrigatório.");
    const strings = (key) => {
        const v = body[key] ?? [];
        if (!Array.isArray(v) || v.some((s) => typeof s !== "string")) throw fail(400, `${LISTS[key]} precisam ser uma lista de textos.`);
        return v.map((s) => s.trim()).filter(Boolean);
    };
    const weekdays = body.weekdays ?? [];
    if (!Array.isArray(weekdays) || weekdays.some((d) => !Number.isInteger(d) || d < 0 || d > 6)) throw fail(400, "Escolha dias da semana válidos.");
    const time = (key) => {
        const v = body[key] ?? null;
        if (v !== null && !(typeof v === "string" && HHMM.test(v))) throw fail(400, "Horário inválido: use o formato 19:00.");
        return v;
    };
    const minValue = body.minValue ?? null;
    if (minValue !== null && !(typeof minValue === "number" && Number.isFinite(minValue) && minValue >= 0)) throw fail(400, "O valor mínimo precisa ser um número maior ou igual a zero.");
    const valueType = body.valueType ?? "total";
    if (!["total", "hora"].includes(valueType)) throw fail(400, "Escolha se o valor é total ou por hora.");
    return {
        name,
        enabled: body.enabled !== false,
        weekdays: [...new Set(weekdays)].sort(),
        startTime: time("startTime"),
        endTime: time("endTime"),
        minValue,
        valueType,
        places: strings("places"),
        sectors: strings("sectors"),
        groups: strings("groups"),
        requireAll: body.requireAll === true,
    };
}

function parseSettings(body) {
    if (!body || typeof body !== "object") throw fail(400, "Os dados enviados são inválidos.");
    const out = {};
    if ("active" in body) {
        if (typeof body.active !== "boolean") throw fail(400, "Ligar ou desligar precisa ser sim ou não.");
        out.active = body.active;
    }
    if ("mode" in body) {
        if (!["auto", "notify"].includes(body.mode)) throw fail(400, "Escolha um modo válido: responder sozinho ou só avisar.");
        out.mode = body.mode;
    }
    if ("reply" in body) {
        if (typeof body.reply !== "string" || !body.reply.trim()) throw fail(400, "O texto da resposta não pode ficar vazio.");
        out.reply = body.reply;
    }
    if ("delayMs" in body) {
        if (!Number.isFinite(body.delayMs) || body.delayMs < 0) throw fail(400, "A espera antes de responder precisa ser um número maior ou igual a zero.");
        out.delayMs = Math.round(body.delayMs);
    }
    if ("speed" in body) {
        if (!["relampago", "rapido", "cuidadoso"].includes(body.speed)) throw fail(400, "Escolha uma velocidade válida.");
        out.speed = body.speed;
    }
    if ("turbo" in body) {
        if (typeof body.turbo !== "boolean") throw fail(400, "O modo turbo precisa ser ligado ou desligado.");
        out.turbo = body.turbo;
    }
    if ("privado" in body) {
        if (typeof body.privado !== "boolean") throw fail(400, "Responder no privado precisa ser ligado ou desligado.");
        out.privado = body.privado;
    }
    if ("maxPerHour" in body) {
        if (!Number.isInteger(body.maxPerHour) || body.maxPerHour < 0) throw fail(400, "O limite por hora precisa ser um número inteiro maior ou igual a zero.");
        out.maxPerHour = body.maxPerHour;
    }
    if ("model" in body) {
        if (!findModel(body.model)) throw fail(400, "IA desconhecida.");
        out.model = body.model;
    }
    if ("onboarded" in body) {
        if (typeof body.onboarded !== "boolean") throw fail(400, "A configuração inicial precisa ser marcada como feita ou não.");
        out.onboarded = body.onboarded;
    }
    return out;
}

const sameSecret = (a, b) => {
    const x = Buffer.from(String(a ?? ""));
    const y = Buffer.from(String(b ?? ""));
    return x.length === y.length && timingSafeEqual(x, y);
};

/** Pedido autorizado? Sem token configurado, tudo passa (dev). */
export function authorized(req, token) {
    if (!token) return true;
    const header = req.headers.authorization ?? "";
    if (header.startsWith("Bearer ") && sameSecret(header.slice(7), token)) return true;
    // EventSource não manda cabeçalho: SSE aceita ?token=.
    return req.url.split("?")[0] === "/api/events" && sameSecret(req.query?.token, token);
}

/**
 * @param {{db: object, engine: object, manager: object, pipeline: object, config: object, logger: object, onShutdown?: () => void}} deps
 */
export async function buildServer({ db, engine, manager, pipeline, config, logger, onShutdown }) {
    const app = Fastify({ loggerInstance: logger });
    const clients = new Set();

    // O que falta pra ligar o app. A IA fica de fora: sem ela valem só as regras de texto.
    const setup = (whatsapp = manager.status()) => {
        const groups = db.groups.list().filter((g) => g.monitored).length;
        const objectives = db.objectives.list().filter((o) => o.enabled).length;
        const aiState = engine.status().state;
        const missing = [];
        if (whatsapp.state !== "connected") missing.push("whatsapp");
        if (!groups) missing.push("groups");
        if (!objectives) missing.push("objective");
        return {
            whatsapp: whatsapp.state === "connected",
            groups,
            objectives,
            ai: aiState === "ready" ? "ready" : aiState === "downloading" ? "downloading" : "absent",
            missing,
            ready: missing.length === 0,
        };
    };
    const MISSING_TEXT = { whatsapp: "conectar o WhatsApp", groups: "escolher os grupos", objective: "criar um objetivo" };

    const status = () => {
        const whatsapp = manager.status();
        return { whatsapp, ai: engine.status(), settings: db.settings.get(), setup: setup(whatsapp), dev: Boolean(config.dev) };
    };

    const broadcast = (event, data) => {
        const frame = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
        for (const res of clients) res.write(frame);
    };
    const onStatus = () => broadcast("status", status());
    const onProposal = (p) => broadcast("proposal", p);
    const onGroups = (g) => broadcast("groups", g);
    events.on("status", onStatus);
    events.on("proposal", onProposal);
    events.on("groups", onGroups);

    // JSON tolerante a corpo vazio (POST sem corpo com content-type json).
    app.addContentTypeParser("application/json", { parseAs: "string" }, (req, body, done) => {
        if (!body) return done(null, {});
        try {
            done(null, JSON.parse(body));
        } catch {
            done(fail(400, "Os dados enviados são inválidos."));
        }
    });

    // CORS só para o app (Tauri) e o front de dev; outra origem é recusada, pra
    // nenhum site aberto no navegador mandar mensagem ou deslogar o WhatsApp.
    const origins = new Set(config.origins ?? []);
    const allowedOrigin = (req) => {
        const o = req.headers.origin;
        return o && origins.has(o) ? o : null;
    };
    app.addHook("onRequest", async (req, reply) => {
        const origin = req.headers.origin;
        if (origin && !origins.has(origin)) return reply.code(403).send({ error: "Origem não permitida." });
        if (origin) {
            reply.header("access-control-allow-origin", origin);
            reply.header("vary", "origin");
            reply.header("access-control-allow-methods", "GET,POST,PUT,DELETE,OPTIONS");
            reply.header("access-control-allow-headers", "content-type, authorization");
        }
        if (req.method === "OPTIONS") return reply.code(204).send();
        if (req.url.startsWith("/api/") && !authorized(req, config.token)) return reply.code(401).send({ error: "Não autorizado." });
    });

    app.setErrorHandler((err, req, reply) => {
        const code = err.statusCode ?? err.status ?? 500;
        if (code >= 500) req.log.error(err);
        const message = err.validation || err.code?.startsWith?.("FST_ERR_CTP") ? "Requisição inválida." : err.message;
        reply.code(code).send({ error: code >= 500 && !err.status ? `Erro interno: ${err.message}` : message });
    });
    app.setNotFoundHandler((req, reply) => reply.code(404).send({ error: "Rota não encontrada." }));

    app.get("/api/status", async () => status());

    app.get("/api/events", (req, reply) => {
        reply.hijack();
        const res = reply.raw;
        const origin = allowedOrigin(req);
        res.writeHead(200, {
            "content-type": "text/event-stream",
            "cache-control": "no-cache, no-transform",
            connection: "keep-alive",
            "x-accel-buffering": "no",
            ...(origin ? { "access-control-allow-origin": origin, vary: "origin" } : {}),
        });
        res.write(`event: status\ndata: ${JSON.stringify(status())}\n\n`);
        clients.add(res);
        const beat = setInterval(() => res.write(": keep-alive\n\n"), 25_000);
        req.raw.on("close", () => {
            clearInterval(beat);
            clients.delete(res);
        });
    });

    app.post("/api/whatsapp/connect", async () => {
        manager.connect();
        return { ok: true };
    });
    app.post("/api/whatsapp/logout", async () => {
        await manager.logout();
        return { ok: true };
    });

    app.get("/api/groups", async () => db.groups.list());
    app.post("/api/groups/refresh", async () => manager.refreshGroups());
    // Vários de uma vez (assistente de início). Jids que não existem são ignorados.
    app.put("/api/groups/monitor", async (req) => {
        const { jids, monitored } = req.body ?? {};
        if (!Array.isArray(jids) || jids.some((j) => typeof j !== "string")) throw fail(400, "Escolha os grupos que quer mudar.");
        if (typeof monitored !== "boolean") throw fail(400, "Escolha se os grupos ficam monitorados ou não.");
        for (const jid of jids) db.groups.setMonitored(jid, monitored);
        const list = db.groups.list();
        events.emit("groups", list);
        events.emit("status");
        return list;
    });
    app.put("/api/groups/:jid", async (req) => {
        if (typeof req.body?.monitored !== "boolean") throw fail(400, "Escolha se o grupo fica monitorado ou não.");
        const group = db.groups.setMonitored(decodeURIComponent(req.params.jid), req.body.monitored);
        if (!group) throw fail(404, "Grupo não encontrado.");
        events.emit("groups", db.groups.list());
        events.emit("status");
        return group;
    });

    const objectiveId = (req) => {
        const id = Number(req.params.id);
        if (!Number.isInteger(id)) throw fail(400, "Objetivo inválido.");
        return id;
    };
    app.get("/api/objectives", async () => db.objectives.list());
    app.post("/api/objectives", async (req) => {
        const o = db.objectives.create(parseObjective(req.body));
        events.emit("status");
        return o;
    });
    app.put("/api/objectives/:id", async (req) => {
        const o = db.objectives.update(objectiveId(req), parseObjective(req.body));
        if (!o) throw fail(404, "Objetivo não encontrado.");
        events.emit("status");
        return o;
    });
    app.delete("/api/objectives/:id", async (req) => {
        if (!db.objectives.remove(objectiveId(req))) throw fail(404, "Objetivo não encontrado.");
        events.emit("status");
        return { ok: true };
    });

    app.get("/api/proposals", async (req) => {
        const { from, to } = req.query;
        for (const d of [from, to]) if (d && !DATE.test(d)) throw fail(400, "Data inválida: use o formato 2026-12-31.");
        let limit = null;
        if (req.query.limit !== undefined) {
            limit = Number(req.query.limit);
            if (!Number.isInteger(limit) || limit < 1 || limit > 200) throw fail(400, "A quantidade precisa ser um número inteiro de 1 a 200.");
        }
        if (!from && !to && limit) return db.proposals.latest(limit);
        const list = db.proposals.range(from || null, to || null);
        return limit ? list.slice(0, limit) : list;
    });
    app.post("/api/proposals/:id/take", async (req) => pipeline.take(Number(req.params.id)));

    app.get("/api/settings", async () => db.settings.get());
    app.put("/api/settings", async (req, reply) => {
        const before = db.settings.get();
        const patch = parseSettings(req.body);
        if (patch.active === true && !before.active) {
            const { ready, missing } = setup();
            if (!ready) {
                const list = missing.map((k) => MISSING_TEXT[k]).join(", ");
                return reply.code(409).send({ error: `Falta configurar antes de ligar: ${list}.`, missing });
            }
        }
        const next = db.settings.update(patch);
        if (next.turbo !== before.turbo) await engine.setTurbo(next.turbo);
        if (next.model !== before.model) await engine.use(next.model);
        events.emit("status");
        return next;
    });

    const system = () => ({
        ramMB: Math.round(os.totalmem() / 1048576),
        freeRamMB: Math.round(os.freemem() / 1048576),
        cores: os.availableParallelism(),
        backend: engine.status().backend ?? null,
    });
    const models = () => listModels(config.modelsDir, { bench: db.bench.all(), system: system() });
    app.get("/api/ai/system", async () => system());
    app.get("/api/ai/models", async () => models());
    app.delete("/api/ai/models/:id", async (req) => {
        const id = req.params.id;
        if (!findModel(id)) throw fail(404, "IA desconhecida.");
        if (db.settings.get().model === id) throw fail(409, "Escolha outra IA antes de apagar esta.");
        await engine.forget(id);
        for (const file of [modelPath(config.modelsDir, id), `${modelPath(config.modelsDir, id)}.part`]) fs.rmSync(file, { force: true });
        db.bench.remove(id);
        events.emit("status");
        return models();
    });
    // Mede o modelo ativo em segundo plano; o progresso vai em status.ai.bench.
    let benching = false;
    app.post("/api/ai/bench", async (req, reply) => {
        if (benching) throw fail(409, "Já existe uma medição em andamento.");
        if (!engine.isReady()) throw fail(409, "Baixe uma IA antes de medir.");
        benching = true;
        const id = engine.status().model;
        const fixtures = loadFixtures();
        engine.setBench({ done: 0, total: fixtures.length });
        (async () => {
            try {
                const r = await runBench(engine, fixtures, { onProgress: (p) => engine.setBench(p) });
                const st = engine.status();
                if (st.model !== id) throw new Error("o modelo mudou durante a medição");
                db.bench.save(id, { avgMs: r.avgMs, p90Ms: r.p90Ms, ok: r.ok, total: r.total, accuracy: r.accuracy, backend: st.backend, turbo: st.turbo });
            } catch (e) {
                req.log.warn(`ia: medição falhou: ${e.message}`);
            } finally {
                benching = false;
                engine.setBench(null);
            }
        })();
        return reply.code(202).send({ started: true });
    });
    app.post("/api/ai/download", async (req) => {
        const id = req.body?.id;
        if (!findModel(id)) throw fail(400, "IA desconhecida.");
        db.settings.update({ model: id });
        await engine.download(id);
        return { ok: true };
    });
    app.post("/api/ai/test", async (req) => {
        const text = req.body?.text;
        if (typeof text !== "string" || !text.trim()) throw fail(400, "Escreva uma mensagem para testar.");
        const { prefilter, extraction, source } = await pipeline.analyze(text);
        const groupJid = req.body.groupJid ?? "";
        const matches = extraction ? matchAll(db.objectives.list(), extraction, { groupJid, text }).results : [];
        // Veredito: só objetivos ativos; não grava, não envia, ignora limite por hora e conflito de agenda.
        const active = extraction ? matchAll(db.objectives.list().filter((o) => o.enabled), extraction, { groupJid, text }) : { results: [], winner: null };
        const verdict = buildVerdict({ prefilter, extraction }, active, db.settings.get());
        return { prefilter, extraction, source, matches, verdict };
    });

    // Importa uma conversa exportada do WhatsApp e mostra o que o app faria. Nada é gravado nem enviado.
    app.post("/api/ai/import", { bodyLimit: 5 * 1024 * 1024 }, async (req) => {
        const { text, useAi, groupJid } = req.body ?? {};
        if (typeof text !== "string" || !text.trim()) throw fail(400, "Cole a conversa exportada do WhatsApp.");
        const ai = useAi === true && engine.isReady();
        const messages = parseExport(text);
        const candidates = messages.filter((m) => looksLikeProposal(m.text));
        const analyzed = candidates.slice(-(ai ? IMPORT_MAX_AI : IMPORT_MAX_RULES));
        const results = [];
        for (const m of analyzed) {
            const at = m.when ? new Date(m.when) : new Date();
            const r = await pipeline.preview(m.text, { groupJid: groupJid ?? "", at, useAi: ai });
            if (r) results.push({ when: m.when, sender: m.sender, text: m.text, ...r });
        }
        return { total: messages.length, candidates: candidates.length, analyzed: results.length, results };
    });

    if (config.dev) {
        // Injeta uma mensagem como se viesse de um grupo; nada é enviado ao WhatsApp.
        app.post("/api/dev/simulate", async (req) => {
            const { text, groupJid, groupName, sender } = req.body ?? {};
            if (typeof text !== "string" || !text.trim()) throw fail(400, "Escreva uma mensagem para simular.");
            return pipeline.handle({
                groupJid: groupJid || "simulacao@g.us",
                groupName: groupName || "Simulação",
                sender: sender || "Simulador",
                text,
                raw: null,
                receivedAt: new Date().toISOString(),
                simulate: true,
            });
        });
    }

    // Encerramento limpo (o app desktop chama ao sair): responde e depois fecha.
    app.post("/api/shutdown", async () => {
        if (!onShutdown) throw fail(404, "Rota não encontrada.");
        setImmediate(onShutdown);
        return { ok: true };
    });

    app.addHook("onClose", async () => {
        events.off("status", onStatus);
        events.off("proposal", onProposal);
        events.off("groups", onGroups);
        for (const res of clients) res.end();
        clients.clear();
    });
    return app;
}
