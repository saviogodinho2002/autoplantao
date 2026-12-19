// Fluxo de cada mensagem: prefiltro -> extração (IA ou regras) -> objetivos -> grava -> responde.
import { createHash } from "node:crypto";
import { events } from "../events.mjs";
import { bareJid, detectContact, formatPhone } from "./contact.mjs";
import { ymd } from "./dates.mjs";
import { matchAll, matchObjective, overlaps } from "./match.mjs";
import { mergeExtractions, rulesComplete } from "./merge.mjs";
import { norm } from "./normalize.mjs";
import { looksLikeProposal } from "./prefilter.mjs";
import { regexExtract } from "./regexExtract.mjs";
import { splitOffers } from "./split.mjs";

const DEDUPE_MS = 30 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;

const httpError = (status, message) => Object.assign(new Error(message), { status });
const sha1 = (s) => createHash("sha1").update(s).digest("hex");
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Razões a gravar: as do objetivo que bateu; senão as do único objetivo, ou de todos, agrupadas por nome. */
export function pickReasons(winner, results) {
    if (winner) return winner.reasons;
    if (!results.length) return ["nenhum objetivo ativo"];
    if (results.length === 1) return results[0].reasons;
    return results.flatMap((r) => r.reasons.map((reason) => `${r.name}: ${reason}`));
}

const ddmm = (date) => `${date.slice(8, 10)}/${date.slice(5, 7)}`;
const range = (x) => `${x.inicio}–${x.fim}`;

/** Aplica as variáveis {data} (DD/MM), {horario} (HH:MM–HH:MM) e {local} na resposta. */
export function renderReply(template, x = {}) {
    const vars = {
        data: x.data ? ddmm(x.data) : "",
        horario: x.inicio && x.fim ? range(x) : x.inicio ?? "",
        local: x.local ?? "",
    };
    return String(template)
        .replace(/\{(data|horario|local)\}/g, (_, k) => vars[k])
        .replace(/[ \t]{2,}/g, " ")
        .trim();
}

/**
 * Resposta no privado: o texto da resposta + o plantão e o grupo onde saiu.
 * Ex.: "Eu pego o plantão de 22/12, 19:00–07:00, Hospital X (PS), divulgado no grupo Plantões BH."
 */
export function renderPrivateReply(template, x = {}, groupName = "") {
    const base = renderReply(template, x).replace(/[\s.!?,;:]+$/, "");
    const place = [x.local, x.setor && x.local ? `(${x.setor})` : x.setor].filter(Boolean).join(" ");
    const parts = [
        x.data && `de ${ddmm(x.data)}`,
        x.inicio && x.fim ? range(x) : x.inicio && `às ${x.inicio}`,
        place,
        groupName && `divulgado no grupo ${groupName}`,
    ].filter(Boolean);
    const [first, ...rest] = parts;
    const head = first?.startsWith("de ") ? `${base} o plantão ${first}` : [`${base} o plantão`, first].filter(Boolean).join(", ");
    return `${[head, ...rest].join(", ")}.`;
}

/** Dia anterior/seguinte de um YYYY-MM-DD. */
const shiftDay = (date, n) => {
    const [y, m, d] = date.split("-").map(Number);
    return ymd(new Date(y, m - 1, d + n));
};

/**
 * @param {{db: object, engine: object, send: (jid: string, text: string, quoted?: object) => Promise<unknown>,
 *   decodeRaw: (s: string) => object, resolvePhone?: (phone: string) => Promise<string|null>,
 *   log?: object, now?: () => Date, wait?: (ms: number) => Promise<void>}} deps
 * `resolvePhone` = JID do WhatsApp de um número (55+DDD+número) ou null se não tem conta.
 */
export function createPipeline({ db, engine, send, decodeRaw, resolvePhone = async () => null, log = console, now = () => new Date(), wait = sleep }) {
    let queue = Promise.resolve();
    // Respostas automáticas agendadas (ainda no atraso): mesmo texto não responde duas vezes.
    const scheduled = new Set();
    // Mesmas respostas por id -> extração: contam pro limite por hora e pro conflito de agenda.
    const inflight = new Map();

    /** Extrai um bloco: IA + regras se a IA está pronta (e `useAi`), senão só regras. */
    async function extractBlock(block, at, useAi = true) {
        const rules = regexExtract(block, at);
        if (useAi && engine.isReady()) {
            try {
                const ai = await engine.extract(block, at, { short: rulesComplete(rules) });
                return { extraction: mergeExtractions(ai, rules, block), source: "ia", rules };
            } catch (e) {
                log.warn?.(`ia: extração falhou, usando regras: ${e.message}`);
            }
        }
        return { extraction: rules, source: "regex", rules };
    }

    /** Prefiltro + extração (mensagem inteira, sem dividir). Usado também pelo /api/ai/test. */
    async function analyze(text, { at = now(), useAi = true } = {}) {
        if (!looksLikeProposal(text)) return { prefilter: false, extraction: null, source: null };
        const { extraction, source } = await extractBlock(text, at, useAi);
        return { prefilter: true, extraction, source };
    }

    /** Extrai e avalia cada bloco da mensagem. Só os blocos que são proposta têm `ev`. */
    async function evaluateBlocks(text, { groupJid, at, useAi, objectives }) {
        const items = [];
        const blocks = splitOffers(text);
        for (let index = 0; index < blocks.length; index += 1) {
            const { extraction, source } = await extractBlock(blocks[index], at, useAi);
            const ev = extraction.eh_proposta ? matchAll(objectives, extraction, { groupJid, text: blocks[index], now: at }) : null;
            items.push({ index, extraction, source, ev });
        }
        return { items, multi: blocks.length > 1 };
    }

    /**
     * Junta os blocos numa decisão só: o primeiro que bate vence; razões prefixadas "item N: " se há 2+.
     * `busy(extração)` = já tem plantão nesse dia/horário: prefere um bloco que bate e está livre.
     */
    function decide(items, busy = () => false) {
        const props = items.filter((it) => it.ev);
        if (!props.length) return null;
        const wins = props.filter((it) => it.ev.winner);
        const win = wins.find((it) => !busy(it.extraction)) ?? wins[0] ?? null;
        const main = win ?? props[0];
        const reasons =
            props.length > 1
                ? props.flatMap((it) => pickReasons(it.ev.winner, it.ev.results).map((r) => `item ${it.index + 1}: ${r}`))
                : pickReasons(main.ev.winner, main.ev.results);
        return { index: main.index, extraction: main.extraction, source: main.source, winner: win?.ev.winner ?? null, reasons: [...reasons] };
    }

    function emitProposal(p) {
        events.emit("proposal", p);
        return p;
    }

    /**
     * Pra onde vai a resposta. Padrão: no grupo, citando a oferta. Se a oferta pede contato
     * ("chama no pv" ou um número) e `privado` está ligado: direto pra pessoa, com o plantão e o grupo.
     * Síncrono no caso comum (o envio sai antes de qualquer outra coisa); só achar um número espera a rede.
     */
    function replyTarget(p, raw, simulate) {
        const settings = db.settings.get();
        const quoted = raw ? decodeRaw(raw) : undefined;
        const group = { jid: p.groupJid, text: renderReply(settings.reply, p.extraction), quoted, note: null };
        const contact = settings.privado ? detectContact(p.text) : null;
        if (!contact) return group;
        const text = renderPrivateReply(settings.reply, p.extraction, p.groupName);
        if (contact.kind === "numero") {
            const phone = formatPhone(contact.phone);
            if (simulate) return { jid: null, text, note: `responderia no privado: ${phone}` };
            return resolvePhone(contact.phone)
                .catch((e) => (log.warn?.(`whatsapp: número ${phone}: ${e.message}`), null))
                .then((jid) => (jid ? { jid, text, note: `respondido no privado: ${phone}` } : { ...group, note: `número ${phone} sem WhatsApp, respondi no grupo` }));
        }
        const key = quoted?.key;
        const sender = key && (key.participant_pn || key.participant);
        if (simulate) return { jid: null, text, note: `responderia no privado: ${p.sender}` };
        if (!sender) return { ...group, note: "pediram pv, mas não achei quem mandou; respondi no grupo" };
        return { jid: bareJid(sender), text, note: `respondido no privado: ${p.sender}` };
    }

    async function sendReply(id, { simulate = false } = {}) {
        const p = db.proposals.get(id);
        const raw = db.proposals.waRaw(id);
        try {
            let target = replyTarget(p, raw, simulate);
            if (target instanceof Promise) target = await target;
            if (!simulate) await send(target.jid, target.text, target.quoted);
            const notes = [target.note, simulate && "simulação: nada foi enviado"].filter(Boolean);
            return emitProposal(
                db.proposals.setStatus(id, {
                    status: "respondida",
                    repliedAt: now().toISOString(),
                    reasons: notes.length ? [...p.reasons, ...notes] : undefined,
                }),
            );
        } catch (e) {
            const failed = db.proposals.setStatus(id, { status: "falhou", reasons: [...p.reasons, `falha ao enviar: ${e.message}`] });
            emitProposal(failed);
            throw Object.assign(new Error(`Falha ao enviar: ${e.message}`), { status: 502 });
        }
    }

    async function replyAfterDelay(id, delayMs, simulate) {
        if (delayMs > 0 && !simulate) await wait(delayMs);
        await sendReply(id, { simulate }).catch((e) => log.warn?.(`whatsapp: ${e.message}`));
    }

    /**
     * Motivo pra não responder por agenda, ou null: já tem plantão respondido (ou resposta em andamento)
     * no mesmo dia, ou um que se sobrepõe no horário (vale virar a noite pro dia seguinte).
     */
    function findConflict(x) {
        if (!x?.data) return null;
        const replied = db.proposals.repliedBetween(shiftDay(x.data, -1), shiftDay(x.data, 1)).map((p) => p.extraction);
        const others = [...replied, ...inflight.values()];
        const sameDay = others.find((other) => other.data === x.data);
        if (sameDay) return `já tem plantão em ${ddmm(x.data)}${sameDay.inicio && sameDay.fim ? ` (${range(sameDay)})` : ""}`;
        if (!x.inicio || !x.fim) return null;
        const clash = others.find((other) => overlaps(x, other));
        return clash ? `conflita com plantão de ${ddmm(clash.data)} ${range(clash)}` : null;
    }

    /** Respostas enviadas na última hora (mais as agendadas). */
    const repliedLastHour = () => db.proposals.countRepliedSince(new Date(now().getTime() - HOUR_MS).toISOString()) + inflight.size;

    /** Resposta rápida: só regras já bastam (data, início, valor, objetivo sem "não informado"). */
    function fastDecision(text, at, objectives, groupJid) {
        const rules = regexExtract(text, at);
        if (!rules.eh_proposta || !rules.data || !rules.inicio || rules.valor == null) return null;
        const ev = matchAll(objectives, rules, { groupJid, text, now: at });
        if (!ev.winner || ev.winner.reasons.some((r) => r.includes("não informado"))) return null;
        return { items: [{ index: 0, extraction: rules, source: "regex", ev }], rules };
    }

    async function process({ groupJid, groupName, sender, text, raw, receivedAt, simulate = false }) {
        if (!looksLikeProposal(text)) return null;
        const settings = db.settings.get();
        const objectives = db.objectives.list().filter((o) => o.enabled);
        const at = now();

        // relampago: só regras antes de responder; rapido: regras se bastam; cuidadoso: sempre IA antes.
        const fast = settings.speed === "rapido" && splitOffers(text).length === 1 ? fastDecision(text, at, objectives, groupJid) : null;
        const items = fast ? fast.items : (await evaluateBlocks(text, { groupJid, at, useAi: settings.speed !== "relampago", objectives })).items;
        const decision = decide(items, (x) => Boolean(findConflict(x)));
        if (!decision) return null;
        const { extraction, source, winner, reasons } = decision;
        const hash = sha1(norm(text));

        let auto = Boolean(winner) && settings.active && settings.mode === "auto";
        const duplicate = auto && (scheduled.has(hash) || db.proposals.repliedSince(hash, new Date(at.getTime() - DEDUPE_MS).toISOString()));
        if (duplicate) reasons.push("já respondida em outro grupo");
        if (auto && !duplicate) {
            const conflict = findConflict(extraction);
            if (conflict) {
                auto = false;
                reasons.push(conflict);
            } else if (settings.maxPerHour > 0 && repliedLastHour() >= settings.maxPerHour) {
                auto = false;
                reasons.push(`limite de ${settings.maxPerHour} respostas por hora atingido`);
            }
        }

        const proposal = db.proposals.insert({
            receivedAt: receivedAt ?? at.toISOString(),
            groupJid,
            groupName,
            sender,
            text,
            extraction,
            source,
            date: extraction.data,
            status: winner ? "pendente" : "incompativel",
            objectiveId: winner?.objectiveId ?? null,
            reasons,
            waRaw: raw ?? null,
            textHash: hash,
        });
        emitProposal(proposal);

        if (auto && !duplicate) {
            scheduled.add(hash);
            inflight.set(proposal.id, extraction);
            const done = clearScheduled(proposal.id, hash);
            const reply = replyAfterDelay(proposal.id, settings.delayMs, simulate).finally(done);
            if (simulate) await reply;
        }

        // Resposta rápida já saiu com as regras; a IA refina a extração depois (sem reenviar).
        if (fast && engine.isReady()) {
            try {
                const ai = await engine.extract(text, at, { short: rulesComplete(fast.rules) });
                const merged = mergeExtractions(ai, fast.rules, text);
                emitProposal(db.proposals.updateExtraction(proposal.id, merged, "ia"));
            } catch (e) {
                log.warn?.(`ia: refinamento falhou: ${e.message}`);
            }
        } else if (settings.speed === "relampago" && winner && engine.isReady()) {
            await reviewWithAi(proposal.id, splitOffers(text)[decision.index] ?? text, at, { groupJid, winner, objectives });
        }
        return db.proposals.get(proposal.id);
    }

    /**
     * Modo relâmpago: a resposta já saiu só com as regras; a IA confere o bloco vencedor depois.
     * Se ela discorda (não é proposta) ou o objetivo deixa de bater, a razão "conferência da IA: ..."
     * entra na proposta e o front avisa. Nada é reenviado nem desfeito.
     */
    async function reviewWithAi(id, block, at, { groupJid, winner, objectives }) {
        try {
            const rules = regexExtract(block, at);
            const ai = await engine.extract(block, at, { short: rulesComplete(rules) });
            const before = db.proposals.get(id);
            let problem = null;
            const merged = mergeExtractions(ai, rules, block);
            // Vale o resultado mesclado: o "não" cru de modelo pequeno erra muito em oferta clara e viraria alarme falso.
            if (!merged.eh_proposta) problem = "pode não ser uma oferta de plantão";
            else {
                const objective = objectives.find((o) => o.id === winner.objectiveId);
                const ev = objective && matchObjective(objective, merged, { groupJid, text: block, now: at });
                if (ev && !ev.ok) problem = ev.reasons.filter((r) => !winner.reasons.includes(r)).join("; ") || "o objetivo deixou de bater";
            }
            let updated = db.proposals.updateExtraction(id, merged, "ia");
            if (problem) updated = db.proposals.setReasons(id, [...before.reasons, `conferência da IA: ${problem}`]);
            emitProposal(updated);
        } catch (e) {
            log.warn?.(`ia: conferência falhou: ${e.message}`);
        }
    }

    const clearScheduled = (id, hash) => () => {
        scheduled.delete(hash);
        inflight.delete(id);
    };

    return {
        analyze,

        /**
         * Avalia sem gravar nem enviar (importação de conversa): vários blocos, `at` = data da mensagem.
         * @returns {Promise<{extraction: object, source: string, wouldReply: boolean, objective: string|null, reasons: string[]}|null>} null se não passa no prefiltro
         */
        async preview(text, { groupJid = "", at = now(), useAi = false } = {}) {
            if (!looksLikeProposal(text)) return null;
            const objectives = db.objectives.list().filter((o) => o.enabled);
            const { items } = await evaluateBlocks(text, { groupJid, at, useAi, objectives });
            const d = decide(items);
            if (!d) return { extraction: items[0].extraction, source: items[0].source, wouldReply: false, objective: null, reasons: ["não é uma proposta"] };
            return { extraction: d.extraction, source: d.source, wouldReply: Boolean(d.winner), objective: d.winner?.name ?? null, reasons: d.reasons };
        },

        /** Entra na fila serial (uma mensagem por vez, pra IA não disputar). Resolve com a Proposal gravada ou null. */
        handle(message) {
            const run = queue.then(() => process(message)).catch((e) => {
                log.error?.(`pipeline: ${e.message}`);
                return null;
            });
            queue = run;
            return run;
        },

        /** Responde agora (botão "Eu pego"). */
        async take(id) {
            const p = db.proposals.get(id);
            if (!p) throw httpError(404, "Proposta não encontrada.");
            if (p.status === "respondida") throw httpError(409, "Proposta já respondida.");
            return sendReply(id);
        },
    };
}
