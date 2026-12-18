// Junta a extração da IA com a das regras. Modelo pequeno erra número, data e
// hora (e às vezes inventa); regex acerta esses quando acha. A IA é melhor pra
// dizer se é proposta e pra ler local/setor, mas só vale o que está no texto.
import { norm } from "./normalize.mjs";
import { parseBR } from "./regexExtract.mjs";

const FROM_RULES = ["data", "inicio", "fim", "duracao_h", "valor", "valor_tipo"];
const FROM_AI = ["local", "cidade", "setor", "especialidade"];

// Indícios no texto normalizado. Sem indício, o campo da IA é invenção.
const DATE_CUE = /\b(hoje|amanha|domingo|segunda|terca|quarta|quinta|sexta|sabado|feriado|natal|reveillon|ano novo|fim de semana|fds)\b|\b\d{1,2}\/\d{1,2}\b|\bdia \d{1,2}\b/;
const TIME_CUE = /\b\d{1,2}\s?h\b|\b\d{1,2}h\d{2}\b|\b\d{1,2}:\d{2}\b|\b(sd|sn|diurno|noturno|manha|tarde|noite|madrugada)\b|\b\d{1,2}\s*(?:as|a|ate|-|–)\s*\d{1,2}\b/;
const DURATION_CUE = /\b\d{1,2}\s?(?:h|hs|horas)\b|\b(sd|sn|diurno|noturno)\b/;
const HOUR_RATE_CUE = /(\/\s*h\b|\bhora\b|\bh\/|por hora|a hora|\/hora)/;
const OFFER_CUE = /plant|\bvagas?\b|cobertura|cobrir|\bsd\b|\bsn\b|\bescala\b/;

/** Oferta clara pelas regras: passou no prefiltro, fala em plantão/vaga/cobertura e tem dia, horário ou valor. */
export const clearOffer = (rules, text) =>
    Boolean(rules.eh_proposta) && OFFER_CUE.test(norm(text)) && Boolean(rules.data || rules.inicio || rules.valor != null);

/** As regras já têm data, início e valor: a IA só precisa ler local/setor (esquema curto). */
export const rulesComplete = (rules) => Boolean(rules.data && rules.inicio && rules.valor != null);

export const hasDateCue = (text) => DATE_CUE.test(norm(text));
export const hasTimeCue = (text) => TIME_CUE.test(norm(text));

/** Todos os números do texto, com "mil"/"k" multiplicando por 1000. */
export function numbersIn(text) {
    const out = [];
    const re = /(\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?|\d+(?:[.,]\d{1,2})?)\s*(mil\b|k\b)?/g;
    for (const m of norm(text).matchAll(re)) {
        const n = m[2] ? Number(m[1].replace(",", ".")) * 1000 : parseBR(m[1]);
        if (Number.isFinite(n)) out.push(n);
    }
    return out;
}

/** Algum pedaço (palavra de 3+ letras) do valor aparece no texto? Corta alucinação. */
export function grounded(value, text) {
    if (typeof value !== "string" || !value.trim()) return false;
    const hay = norm(text);
    const words = norm(value).split(/[^a-z0-9]+/).filter((w) => w.length >= 3);
    if (!words.length) return hay.includes(norm(value));
    return words.some((w) => hay.includes(w));
}

/**
 * @param {object} ai     extração da IA (já limpa)
 * @param {object} rules  extração por regras do mesmo texto
 */
export function mergeExtractions(ai, rules, text) {
    const out = { ...ai };
    const t = norm(text);
    // Modelo pequeno às vezes diz "não é proposta" pra oferta óbvia; as regras não deixam derrubar.
    if (!out.eh_proposta && clearOffer(rules, text)) out.eh_proposta = true;
    for (const key of FROM_RULES) {
        if (rules[key] != null) out[key] = rules[key];
    }
    // Data/horário/duração só valem com indício no texto ("plantao na unimed 10mil" não tem dia nem hora).
    if (rules.data == null && !DATE_CUE.test(t)) out.data = null;
    if (rules.inicio == null && !TIME_CUE.test(t)) {
        out.inicio = null;
        out.fim = null;
    }
    if (rules.duracao_h == null && !DURATION_CUE.test(t) && (out.inicio == null || out.fim == null)) out.duracao_h = null;
    // Valor da IA precisa ser um número que está no texto (1.500, 10mil, 10k...).
    if (rules.valor == null && out.valor != null && !numbersIn(text).some((n) => Math.abs(n - out.valor) < 0.01)) {
        out.valor = null;
        out.valor_tipo = null;
    }
    // "Por hora" só se o texto falar em hora (modelo pequeno chuta "hora").
    if (rules.valor == null && out.valor_tipo === "hora" && !HOUR_RATE_CUE.test(t)) out.valor_tipo = "total";
    if (out.valor == null) out.valor_tipo = null;
    for (const key of FROM_AI) {
        out[key] = grounded(ai[key], text) ? ai[key] : rules[key];
    }
    // Abreviação do mesmo setor vira o nome padronizado das regras ("PS" -> "Pronto Socorro (PS)"); "UTI adulto" fica.
    if (rules.setor && (!out.setor || norm(rules.setor).includes(norm(out.setor)))) out.setor = rules.setor;
    if (out.obs && !grounded(out.obs, text)) out.obs = null;
    return out;
}
