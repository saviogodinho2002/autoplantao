// Filtro barato: descarta conversa óbvia antes de gastar IA.
import { norm } from "./normalize.mjs";

const SIGNALS = [
    /\bvagas?\b/,
    /cobertura|cobrir|\bcobre\b/,
    /\bescala/,
    /substitui/,
    /disponivel/,
    /r\$/,
    /\breais\b/,
    /\bvalor\b/,
    /\b\d{1,2}\s?h\b/,
    /\b\d{1,2}[:h]\d{2}\b/,
    /\b\d{1,2}\/\d{1,2}\b/,
    /\bdiurno\b/,
    /\bnoturno\b/,
    /\bturno\b/,
    /\buti\b/,
    /\bps\b/,
    /pronto socorro/,
    /\benfermaria\b/,
    /centro cirurgico/,
    /\bhospital\b/,
    /\bupa\b/,
    /\bsd\b/,
    /\bsn\b/,
];

const MIN_LEN = 15;
const MIN_SIGNALS = 2;

const SHORT_REPLIES = new Set(["eu pego", "pego", "quero", "eu", "interesse", "tenho interesse", "eu quero"]);
const SHORT_MAX = 25;

// [regex sobre texto normalizado, motivo]: pergunta, pedido ou aviso de vaga encerrada.
const NEGATIVES = [
    [/\balguem sabe\b/, "pergunta (alguém sabe)"],
    [/\bquanto (paga|ta pagando|esta pagando|pagam)\b/, "pergunta de valor"],
    [/\b(procuro|preciso de) plantao\b|\b(estou|to|tou) procurando\b/, "procurando plantão (não oferece)"],
    [/\balguem tem plantao\b/, "pergunta (alguém tem plantão)"],
    [/preenchid|\bja (foi|fechou|consegui)\b|encerrad|\bnao precisa mais\b|cancelad/, "vaga encerrada"],
];

/** Motivo de NÃO ser oferta (resposta curta, pergunta, vaga encerrada), ou null. */
export function negativeSignal(text) {
    const t = norm(text);
    const bare = t.replace(/[^a-z0-9 ]/g, "").replace(/\s+/g, " ").trim();
    if (bare.length <= SHORT_MAX && SHORT_REPLIES.has(bare)) return "resposta curta (não é oferta)";
    for (const [re, reason] of NEGATIVES) if (re.test(t)) return reason;
    return null;
}

/** true se o texto parece uma proposta de plantão. */
export function looksLikeProposal(text) {
    if (negativeSignal(text)) return false;
    const t = norm(text);
    if (t.length >= MIN_LEN && t.includes("plant")) return true;
    let hits = 0;
    for (const re of SIGNALS) if (re.test(t) && ++hits >= MIN_SIGNALS) return true;
    return false;
}
