// IA local (node-llama-cpp): baixa, carrega e extrai dados da mensagem.
// O binding é carregado por import dinâmico: se falhar, o servidor sobe do mesmo jeito.
import fs from "node:fs";
import os from "node:os";
import { events } from "../events.mjs";
import { WEEKDAY_NAMES, normalizeTime, validDate, ymd } from "../pipeline/dates.mjs";
import { findModel, isDownloaded, modelPath } from "./models.mjs";

/**
 * Threads da IA: metade dos núcleos, no máximo 4 (AI_THREADS sobrescreve).
 * Todos os núcleos deixam o llama.cpp ~100x mais lento quando a máquina tem
 * outra carga (as threads ficam em espera ativa disputando CPU).
 */
export function aiThreads(env = process.env, cores = os.availableParallelism()) {
    const fixed = Number(env.AI_THREADS);
    if (Number.isInteger(fixed) && fixed > 0) return fixed;
    return Math.max(1, Math.min(4, Math.floor(cores / 2)));
}

/** Schema JSON aceito pelo grammar (todos os campos obrigatórios; "nulo" via type com "null"). */
export const EXTRACTION_SCHEMA = {
    type: "object",
    properties: {
        eh_proposta: { type: "boolean" },
        confianca: { type: "number" },
        data: { type: ["string", "null"] },
        inicio: { type: ["string", "null"] },
        fim: { type: ["string", "null"] },
        duracao_h: { type: ["number", "null"] },
        valor: { type: ["number", "null"] },
        valor_tipo: { enum: ["total", "hora", null] },
        local: { type: ["string", "null"] },
        cidade: { type: ["string", "null"] },
        setor: { type: ["string", "null"] },
        especialidade: { type: ["string", "null"] },
        obs: { type: ["string", "null"] },
    },
};

/** Esquema curto: só o que as regras não sabem ler (usado quando data, início e valor já saíram das regras). */
export const SHORT_SCHEMA = {
    type: "object",
    properties: {
        eh_proposta: { type: "boolean" },
        local: { type: ["string", "null"] },
        cidade: { type: ["string", "null"] },
        setor: { type: ["string", "null"] },
        especialidade: { type: ["string", "null"] },
    },
};

export const SYSTEM_PROMPT = `Você lê mensagens de grupos de WhatsApp de médicos e enfermeiros e extrai dados de ofertas de plantão.
Responda só com JSON. Campos:
- eh_proposta: true se a mensagem oferece um plantão ou procura quem cubra um (ex.: "Plantão UTI sábado 19h R$ 1500", "Preciso de cobertura amanhã no PS"). false para pergunta, conversa, cumprimento ou vaga já preenchida.
- confianca: de 0 a 1.
- data: dia do plantão em YYYY-MM-DD (resolva "hoje", "amanhã", dias da semana a partir da data de hoje informada).
- inicio, fim: horários HH:MM (24h). "SD" = diurno 07:00-19:00; "SN" = noturno 19:00-07:00.
- duracao_h: duração em horas.
- valor: número em reais (sem R$). valor_tipo: "total" (valor do plantão) ou "hora" (valor por hora).
- local: hospital/unidade; cidade; setor (UTI, PS, enfermaria...); especialidade.
- obs: observação curta útil, se houver.
Use null quando a informação não estiver na mensagem. Não invente.`;

export const SHORT_SYSTEM_PROMPT = `Você lê mensagens de grupos de WhatsApp de médicos e enfermeiros e extrai dados de ofertas de plantão.
Responda só com JSON. Campos:
- eh_proposta: true se a mensagem oferece um plantão ou procura quem cubra um (ex.: "Plantão UTI sábado 19h R$ 1500", "Preciso de cobertura amanhã no PS"). false para pergunta, conversa, cumprimento ou vaga já preenchida.
- local: hospital/unidade; cidade; setor (UTI, PS, enfermaria...); especialidade.
Use null quando a informação não estiver na mensagem. Não invente.`;

/** Pós-processa a saída do modelo: horas HH:MM, data válida, números sãos. */
export function cleanExtraction(raw) {
    const str = (v) => (typeof v === "string" && v.trim() ? v.trim() : null);
    const num = (v) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null);
    const valor = num(raw.valor);
    return {
        eh_proposta: raw.eh_proposta === true,
        confianca: Math.min(1, Math.max(0, num(raw.confianca) ?? 0.5)),
        data: validDate(str(raw.data)),
        inicio: normalizeTime(raw.inicio),
        fim: normalizeTime(raw.fim),
        duracao_h: num(raw.duracao_h),
        valor,
        valor_tipo: valor == null ? null : raw.valor_tipo === "hora" ? "hora" : "total",
        local: str(raw.local),
        cidade: str(raw.cidade),
        setor: str(raw.setor),
        especialidade: str(raw.especialidade),
        obs: str(raw.obs),
    };
}

export const userPrompt = (text, now) => `Hoje é ${ymd(now)} (${WEEKDAY_NAMES[now.getDay()]}).\n\nMensagem:\n${text}`;

const EARLY_STOP = /"eh_proposta"\s*:\s*false/;

export function createEngine({ modelsDir, log = console, turbo = false }) {
    const st = { model: "", state: "absent", progress: null, error: null, backend: null, turbo: Boolean(turbo), bench: null };
    const durations = []; // últimas extrações (ms)
    let llama = null;
    let model = null;
    let context = null;
    let grammars = null; // { full, short }
    let histories = null; // histórico inicial (só o system prompt) de cada esquema
    let session = null; // uma sessão só; o histórico é trocado antes de cada prompt
    let sequence = null;
    let chatWrapper = "auto";
    let downloader = null;
    let queue = Promise.resolve();
    let token = 0; // invalida carga/baixa antiga quando o modelo muda

    const set = (patch) => {
        Object.assign(st, patch);
        events.emit("status");
    };

    async function unload() {
        const old = { context, model };
        context = model = grammars = histories = sequence = null;
        const oldSession = session;
        session = null;
        oldSession?.dispose({ disposeSequence: false });
        chatWrapper = "auto";
        await old.context?.dispose().catch(() => {});
        await old.model?.dispose().catch(() => {});
    }

    async function load(id, mine) {
        set({ model: id, state: "loading", progress: null, error: null });
        try {
            await unload();
            const { getLlama, resolveChatWrapper, QwenChatWrapper, LlamaChatSession } = await import("node-llama-cpp");
            // build "never": só binários prontos (o app não tem compilador; sem CUDA no Linux cai para Vulkan ou CPU)
            llama ??= await getLlama({ gpu: "auto", build: "never" });
            st.backend = llama.gpu || "cpu";
            const m = await llama.loadModel({ modelPath: modelPath(modelsDir, id), ...(st.turbo ? { useMlock: true } : {}) });
            const threads = st.turbo ? os.availableParallelism() : aiThreads();
            const ctx = await m.createContext({
                contextSize: 4096,
                ...(st.turbo ? { batchSize: 1024 } : {}),
                ...(llama.gpu ? {} : { threads }),
            });
            const g = { full: await llama.createGrammarForJsonSchema(EXTRACTION_SCHEMA), short: await llama.createGrammarForJsonSchema(SHORT_SCHEMA) };
            if (mine !== token) {
                await ctx.dispose();
                await m.dispose();
                return;
            }
            model = m;
            context = ctx;
            grammars = g;
            // Uma sequência e uma sessão só, reaproveitadas a cada extração.
            sequence = ctx.getSequence();
            // Qwen abre <think> sozinho e o JSON do grammar cairia dentro do pensamento.
            chatWrapper = resolveChatWrapper(m) instanceof QwenChatWrapper ? new QwenChatWrapper({ thoughts: "discourage" }) : "auto";
            histories = {
                full: [{ type: "system", text: SYSTEM_PROMPT }],
                short: [{ type: "system", text: SHORT_SYSTEM_PROMPT }],
            };
            session = new LlamaChatSession({ contextSequence: sequence, chatWrapper });
            // Aquecimento: a primeira extração paga a carga lenta do modelo; descartável.
            await run("Plantão UTI sábado 19h R$ 1500", new Date(), { short: false }).catch((e) => log.warn?.(`ia: aquecimento falhou: ${e.message}`));
            if (mine !== token) return;
            set({ state: "ready" });
        } catch (e) {
            log.error?.(`ia: falha ao carregar ${id}: ${e.message}`);
            if (mine === token) set({ state: "error", error: `Falha ao carregar o modelo: ${e.message}` });
        }
    }

    /**
     * Uma extração, sem fila nem estatística. O histórico volta ao system prompt do esquema
     * (sem apagar a sequência): o node-llama-cpp reaproveita o prefixo de tokens já avaliado
     * (sequence.adaptStateToTokens só apaga a partir do primeiro token diferente).
     */
    async function run(text, now, { short }) {
        if (!session || !grammars) throw new Error("IA não está pronta.");
        const grammar = short ? grammars.short : grammars.full;
        session.setChatHistory(short ? histories.short : histories.full);
        const abort = new AbortController();
        let seen = "";
        const out = await session.prompt(userPrompt(text, now), {
            grammar,
            temperature: 0,
            maxTokens: 400,
            budgets: { thoughtTokens: 0 },
            signal: abort.signal,
            stopOnAbortSignal: true,
            // "Não é proposta": o resto do JSON não importa, para de gerar.
            onTextChunk(chunk) {
                seen += chunk;
                if (EARLY_STOP.test(seen)) abort.abort();
            },
        });
        if (abort.signal.aborted || EARLY_STOP.test(out)) return cleanExtraction({ eh_proposta: false });
        return cleanExtraction(grammar.parse(out));
    }

    return {
        status: () => ({ ...st, avgMs: durations.length ? Math.round(durations.reduce((a, b) => a + b, 0) / durations.length) : null }),
        isReady: () => st.state === "ready",

        /** Escolhe o modelo ativo: carrega se já baixado, senão fica "absent". */
        async use(id) {
            if (!findModel(id)) throw new Error(`Modelo desconhecido: ${id}`);
            if (id === st.model && ["ready", "loading", "downloading"].includes(st.state)) return;
            const mine = ++token;
            downloader?.cancel().catch(() => {});
            downloader = null;
            if (isDownloaded(modelsDir, id)) return load(id, mine);
            await unload();
            set({ model: id, state: "absent", progress: null, error: null });
        },

        /** Baixa o modelo (vira o ativo) e carrega. Retorna quando começa; o resto vai por status. */
        async download(id) {
            const info = findModel(id);
            if (!info) throw new Error(`Modelo desconhecido: ${id}`);
            const mine = ++token;
            downloader?.cancel().catch(() => {});
            await unload();
            set({ model: id, state: "downloading", progress: 0, error: null });
            (async () => {
                try {
                    fs.mkdirSync(modelsDir, { recursive: true });
                    const { createModelDownloader } = await import("node-llama-cpp");
                    let last = 0;
                    downloader = await createModelDownloader({
                        modelUri: info.uri,
                        dirPath: modelsDir,
                        fileName: `${id}.gguf`,
                        onProgress({ totalSize, downloadedSize }) {
                            const p = totalSize ? downloadedSize / totalSize : 0;
                            if (mine === token && (p - last >= 0.01 || p === 1)) {
                                last = p;
                                set({ progress: p });
                            }
                        },
                    });
                    await downloader.download();
                    downloader = null;
                    if (mine === token) await load(id, mine);
                } catch (e) {
                    if (mine !== token) return;
                    log.error?.(`ia: falha ao baixar ${id}: ${e.message}`);
                    set({ state: "error", progress: null, error: `Falha ao baixar o modelo: ${e.message}` });
                }
            })();
        },

        /** Extrai dados da mensagem (uma por vez). `short` pede só eh_proposta/local/cidade/setor/especialidade. */
        extract(text, now = new Date(), { short = false } = {}) {
            const job = async () => {
                if (st.state !== "ready" || !sequence) throw new Error("IA não está pronta.");
                const started = Date.now();
                const clean = await run(text, now, { short });
                durations.push(Date.now() - started);
                if (durations.length > 20) durations.shift();
                events.emit("status");
                return clean;
            };
            const result = queue.then(job, job);
            queue = result.catch(() => {});
            return result;
        },

        /** Liga/desliga o modo turbo; recarrega o modelo se há um carregado. */
        async setTurbo(value) {
            const next = Boolean(value);
            if (next === st.turbo) return;
            st.turbo = next;
            if (model && st.model) await load(st.model, ++token);
            else events.emit("status");
        },

        /** Progresso da medição de velocidade ({done,total}) ou null. */
        setBench(progress) {
            set({ bench: progress });
        },

        /** O arquivo do modelo vai ser apagado: se ele é o atual, descarrega. */
        async forget(id) {
            if (id !== st.model) return;
            token += 1;
            await downloader?.cancel().catch(() => {});
            downloader = null;
            await unload();
            set({ state: "absent", progress: null, error: null, backend: null });
        },

        async close() {
            token += 1;
            await downloader?.cancel().catch(() => {});
            await unload();
            await llama?.dispose().catch(() => {});
        },
    };
}
