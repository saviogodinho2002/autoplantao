// Datas e horas em texto livre (PT-BR). Tudo puro: recebe `now` (Date).
import { norm } from "./normalize.mjs";

const pad = (n) => String(n).padStart(2, "0");

/** Date -> YYYY-MM-DD (fuso local). */
export const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const startOfDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());

export const WEEKDAY_NAMES = ["domingo", "segunda-feira", "terça-feira", "quarta-feira", "quinta-feira", "sexta-feira", "sábado"];
const WEEKDAY_RE = /\b(domingo|segunda|terca|quarta|quinta|sexta|sabado)\b/;
const WEEKDAY_INDEX = { domingo: 0, segunda: 1, terca: 2, quarta: 3, quinta: 4, sexta: 5, sabado: 6 };

/** Dia da semana (0=domingo) de um YYYY-MM-DD, ou null. */
export function weekdayOf(dateStr) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr ?? "");
    if (!m) return null;
    const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
    return Number.isNaN(d.getTime()) ? null : d.getUTCDay();
}

/** YYYY-MM-DD válido (data real) ou null. */
export function validDate(s) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s ?? "");
    if (!m) return null;
    const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
    return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3] ? s : null;
}

/** dd/mm ou dd/mm/aa(aa): sem ano, vale o atual, ou o próximo se já passou de ~2 meses. */
function explicitDate(t, now) {
    const m = /\b(\d{1,2})\/(\d{1,2})(?:\/(\d{4}|\d{2}))?\b/.exec(t);
    if (!m) return null;
    const day = +m[1];
    const month = +m[2];
    const today = startOfDay(now);
    if (m[3]) {
        const year = m[3].length === 2 ? 2000 + +m[3] : +m[3];
        return validDate(`${year}-${pad(month)}-${pad(day)}`);
    }
    let year = today.getFullYear();
    let found = validDate(`${year}-${pad(month)}-${pad(day)}`);
    if (found && new Date(`${found}T00:00:00`) < addDays(today, -60)) found = validDate(`${year + 1}-${pad(month)}-${pad(day)}`);
    return found;
}

/** "dia 22": este mês se o dia não passou, senão o próximo (só datas reais). */
function dayOnly(t, now) {
    const m = /\bdia (\d{1,2})\b(?!\s*[\/:h])/.exec(t);
    if (!m) return null;
    const day = +m[1];
    const today = startOfDay(now);
    for (let i = day >= today.getDate() ? 0 : 1; i < 14; i += 1) {
        const ref = new Date(today.getFullYear(), today.getMonth() + i, 1);
        const found = validDate(`${ref.getFullYear()}-${pad(ref.getMonth() + 1)}-${pad(day)}`);
        if (found) return found;
    }
    return null;
}

/** Resolve a data citada no texto para YYYY-MM-DD, ou null. */
export function resolveDate(text, now) {
    const t = norm(text);
    const today = startOfDay(now);
    const explicit = explicitDate(t, now);
    if (explicit) return explicit;
    const byDay = dayOnly(t, now);
    if (byDay) return byDay;
    if (/\bdepois de amanha\b/.test(t)) return ymd(addDays(today, 2));
    if (/\bamanha\b/.test(t)) return ymd(addDays(today, 1));
    if (/\bhoje\b/.test(t)) return ymd(today);
    const w = WEEKDAY_RE.exec(t);
    if (w) return ymd(addDays(today, (WEEKDAY_INDEX[w[1]] - today.getDay() + 7) % 7));
    return null;
}

/** "HH:MM" a partir de hora e minuto (24 vira 00:00); null se inválido. */
export function hhmm(h, m = 0) {
    h = Number(h);
    m = Number(m);
    if (!Number.isInteger(h) || !Number.isInteger(m) || h < 0 || h > 24 || m < 0 || m > 59 || (h === 24 && m)) return null;
    return `${pad(h % 24)}:${pad(m)}`;
}

/** Normaliza "7:5", "07:00" etc. para HH:MM válido, ou null. */
export function normalizeTime(s) {
    const m = /^(\d{1,2})(?::|h)?(\d{2})?$/.exec(String(s ?? "").trim().toLowerCase());
    return m ? hhmm(m[1], m[2] ?? 0) : null;
}

/** "HH:MM" -> minutos desde 0h, ou null. */
export function toMinutes(s) {
    const m = /^(\d{2}):(\d{2})$/.exec(s ?? "");
    return m ? +m[1] * 60 + +m[2] : null;
}

/** Duração em horas entre início e fim (fim <= início vira a noite; igual = 24h), ou null. */
export function durationBetween(inicio, fim) {
    const a = toMinutes(inicio);
    const b = toMinutes(fim);
    if (a == null || b == null) return null;
    const diff = b > a ? b - a : b + 1440 - a;
    return diff / 60;
}

const TIME = String.raw`(\d{1,2})(?:h(\d{2})?|:(\d{2}))?`;
const RANGE_RE = new RegExp(String.raw`(?<![\d/:.,])${TIME}\s*(-|–|—|as|a|ate)\s*${TIME}(?![\d/:])`);
const MARKED_RE = /(?<![\d/:.,])(\d{1,2})(?:h(\d{2})?|:(\d{2}))(?![\d:])/g;

const MONTHS_AFTER = /^\s*(?:de\s+)?(?:jan|fev|mar|abr|mai|jun|jul|ago|set|out|nov|dez)/;

/** "das 7 as 19", "de 7 a 19" (sem h): precedido de das/de ou seguido de h; não vale pra dias nem valores. */
function bareRangeOk(t, m) {
    const before = t.slice(0, m.index);
    const after = t.slice(m.index + m[0].length);
    if (MONTHS_AFTER.test(after) || /^\s*(?:mil\b|k\b|reais|conto|%)/.test(after)) return false;
    return /\b(?:das|de)\s+$/.test(before) || /^\s*h\b/.test(after);
}

/** Intervalo de horas: "7h às 19h", "19:00 - 07:00", "19-07". {inicio, fim} ou null. */
export function parseTimeRange(text) {
    const t = norm(text);
    // Sem marcador (h/:) só vale o "19-07" com dois dígitos de cada lado.
    for (const m of t.matchAll(new RegExp(RANGE_RE.source, "g"))) {
        const [raw, h1, a1, b1, sep, h2, a2, b2] = m;
        const marked = /[h:]/.test(raw);
        if (!marked && !(/^[-–—]$/.test(sep) && h1.length === 2 && h2.length === 2) && !bareRangeOk(t, m)) continue;
        const inicio = hhmm(h1, a1 ?? b1 ?? 0);
        const fim = hhmm(h2, a2 ?? b2 ?? 0);
        if (inicio && fim) return { inicio, fim };
    }
    return null;
}

/** Todas as horas com marcador ("19h", "19:00", "19h30"), em ordem. */
export function parseTimes(text) {
    const out = [];
    for (const m of norm(text).matchAll(MARKED_RE)) {
        const v = hhmm(m[1], m[2] ?? m[3] ?? 0);
        if (v) out.push(v);
    }
    return out;
}
