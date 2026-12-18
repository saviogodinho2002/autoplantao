// Extração por regras (fallback sem modelo de IA).
import { durationBetween, hhmm, parseTimeRange, parseTimes, resolveDate } from "./dates.mjs";
import { norm } from "./normalize.mjs";
import { looksLikeProposal } from "./prefilter.mjs";

// [regex sobre texto normalizado, rótulo]. Mais específicos primeiro.
const SECTORS = [
    [/\buti neonatal\b|\butin\b/, "UTI neonatal"],
    [/\buti\b/, "UTI"],
    [/pronto socorro|\bps\b/, "Pronto Socorro (PS)"],
    [/\bemergencia\b/, "Emergência"],
    [/\benfermaria\b/, "Enfermaria"],
    [/centro cirurgico/, "Centro cirúrgico"],
    [/clinica medica/, "Clínica médica"],
    [/\bpediatria\b/, "Pediatria"],
    [/\bobstetricia\b/, "Obstetrícia"],
    [/\bortopedia\b/, "Ortopedia"],
    [/\bupa\b/, "UPA"],
    [/\bsamu\b/, "SAMU"],
    [/\bambulatorio\b/, "Ambulatório"],
];

const NUM = String.raw`(\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?|\d+(?:,\d{1,2})?)`;

/** "1.500", "1.500,50", "120,5", "1500" -> número. */
export function parseBR(s) {
    const n = Number(String(s).replace(/\.(?=\d{3}(\D|$))/g, "").replace(",", "."));
    return Number.isFinite(n) ? n : null;
}

function findValue(t) {
    const mil = new RegExp(String.raw`(?<![\d.,])(\d+(?:[.,]\d+)?)\s*(?:mil|k)\b`).exec(t);
    const patterns = [
        new RegExp(String.raw`r\$\s?${NUM}`),
        new RegExp(String.raw`${NUM}\s*(?:reais|conto)`),
        new RegExp(String.raw`\bvalor\s*(?:de|:|=)?\s*(?:r\$\s?)?${NUM}`),
    ];
    for (const re of patterns) {
        const m = re.exec(t);
        if (m) return { valor: parseBR(m[1]), end: m.index + m[0].length };
    }
    if (mil) return { valor: Number(mil[1].replace(",", ".")) * 1000, end: mil.index + mil[0].length };
    return null;
}

const isPerHour = (t, end) => /\bpor hora\b|\ba hora\b|\bp\/\s?h(?:ora)?\b/.test(t) || /^\s*\/\s?h(?:ora)?\b/.test(t.slice(end));

const DURATION_RE = /(?<![\d:h])(?<!\bas )(?<!\bdas )(?<!\ba )(6|8|12|24|36|48)\s?(?:h|horas)\b(?!\d)/;

function findLocal(text) {
    const re = /(?<![\p{L}])(hospital|hu|upa|cl[ií]nica)\s+(.+?)(?=\s+-\s|,|\n|\r|\s+(?:dia|s[aá]bado|domingo|segunda|ter[cç]a|quarta|quinta|sexta|hoje|amanh[aã]|r\$|das|[àa]s|valor|pagamento|para|pra)(?![\p{L}])|\s+\d|$)/iu;
    const m = re.exec(text);
    return m ? `${m[1]} ${m[2]}`.trim() : null;
}

/** Extração por regras (formato `Extraction` do contrato). */
export function regexExtract(text, now = new Date()) {
    const t = norm(text);
    const val = findValue(t);
    const hora = val ? isPerHour(t, val.end) : false;

    // Duração explícita sai do texto antes de procurar horas, pra "12h" não virar início.
    const range = parseTimeRange(t);
    const durMatch = range ? null : DURATION_RE.exec(t);
    const rest = durMatch ? t.slice(0, durMatch.index) + " " + t.slice(durMatch.index + durMatch[0].length) : t;

    let inicio = null;
    let fim = null;
    if (range) ({ inicio, fim } = range);
    else [inicio = null] = parseTimes(rest);

    let duracao = durMatch ? Number(durMatch[1]) : null;
    if (!inicio) {
        const sd = /\bsd\b/.test(t);
        const sn = /\bsn\b/.test(t);
        if (sd !== sn) [inicio, fim] = sd ? [hhmm(7), hhmm(19)] : [hhmm(19), hhmm(7)];
    }
    if (inicio && !fim && duracao) {
        const [h, m] = inicio.split(":").map(Number);
        fim = hhmm(Math.floor((h * 60 + m + duracao * 60) / 60) % 24, (h * 60 + m + duracao * 60) % 60);
    }
    if (!duracao) duracao = durationBetween(inicio, fim);

    const setor = SECTORS.find(([re]) => re.test(t))?.[1] ?? null;
    return {
        eh_proposta: looksLikeProposal(text),
        confianca: 0.5,
        data: resolveDate(text, now),
        inicio,
        fim,
        duracao_h: duracao,
        valor: val?.valor ?? null,
        valor_tipo: val ? (hora ? "hora" : "total") : null,
        local: findLocal(text),
        cidade: null,
        setor,
        especialidade: null,
        obs: null,
    };
}
