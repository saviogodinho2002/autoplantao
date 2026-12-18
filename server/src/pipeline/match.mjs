// Compara uma extração com os objetivos. Puro: sem IO.
import { durationBetween, toMinutes, weekdayOf, WEEKDAY_NAMES, ymd } from "./dates.mjs";
import { norm } from "./normalize.mjs";

const money = (n) => `R$ ${Number(n).toLocaleString("pt-BR", { maximumFractionDigits: 2 })}`;
const quote = (s) => `"${s}"`;

/** Termo contido no texto normalizado; termos curtos (ps, hu) só como palavra inteira. */
function contains(hay, term) {
    if (!term) return false;
    if (term.length > 3) return hay.includes(term);
    const esc = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp(`(^|[^a-z0-9])${esc}($|[^a-z0-9])`).test(hay);
}

const terms = (list) => list.map(norm).filter(Boolean);

// Cada regra devolve {pass: true|false|null, reason}; null = dado desconhecido.
function ruleGroups(o, { groupJid }) {
    if (!o.groups.length) return null;
    const ok = o.groups.includes(groupJid);
    return { pass: ok, reason: ok ? "grupo permitido pelo objetivo" : "grupo fora dos grupos do objetivo" };
}

/** Data já passada (antes de hoje) reprova. */
function rulePast(x, now) {
    if (!x.data || x.data >= ymd(now)) return null;
    const [, m, d] = x.data.split("-");
    return { pass: false, reason: `data ${d}/${m} já passou` };
}

function ruleWeekdays(o, x) {
    if (!o.weekdays.length) return null;
    const day = weekdayOf(x.data);
    if (day == null) return { pass: null, unknown: "dia da semana" };
    const ok = o.weekdays.includes(day);
    return { pass: ok, reason: `${WEEKDAY_NAMES[day]} ${ok ? "está entre os" : "fora dos"} dias aceitos` };
}

function ruleWindow(o, x) {
    if (!o.startTime && !o.endTime) return null;
    const ws = toMinutes(o.startTime ?? "00:00");
    let we = o.endTime ? toMinutes(o.endTime) : 1440;
    if (we <= ws) we += 1440;
    const label = `${o.startTime ?? "00:00"}–${o.endTime ?? "24:00"}`;
    const ps = toMinutes(x.inicio);
    if (ps == null) return { pass: null, unknown: "horário" };
    let pe = toMinutes(x.fim);
    const shifts = [0, 1440];
    if (pe == null) {
        const ok = shifts.some((k) => ps + k >= ws && ps + k < we);
        return { pass: ok, reason: `início ${x.inicio} ${ok ? "dentro da" : "fora da"} janela ${label}` };
    }
    if (pe <= ps) pe += 1440;
    const ok = shifts.some((k) => ps + k >= ws && pe + k <= we);
    return { pass: ok, reason: `horário ${x.inicio}–${x.fim} ${ok ? "dentro da" : "fora da"} janela ${label}` };
}

function ruleValue(o, x) {
    if (o.minValue == null) return null;
    if (x.valor == null) return { pass: null, unknown: "valor" };
    const hourly = x.valor_tipo === "hora";
    const dur = x.duracao_h ?? durationBetween(x.inicio, x.fim);
    let amount;
    if (o.valueType === "hora") {
        amount = hourly ? x.valor : dur ? x.valor / dur : null;
        if (amount == null) return { pass: null, unknown: "duração (necessária pro valor por hora)" };
    } else {
        amount = hourly ? (dur ? x.valor * dur : null) : x.valor;
        if (amount == null) return { pass: null, unknown: "duração (necessária pro valor total)" };
    }
    const what = o.valueType === "hora" ? "valor/hora" : "valor";
    const ok = amount >= o.minValue;
    const rel = ok ? "atinge o mínimo" : "abaixo do mínimo";
    return { pass: ok, reason: `${what} ${money(amount)} ${rel} ${money(o.minValue)}` };
}

/** places/sectors: termo em `fields`; só sem nenhum campo identificado cai no texto inteiro. */
function ruleTerms(label, list, fields, text) {
    if (!list.length) return null;
    const want = terms(list);
    const shown = fields.filter(Boolean).join(" / ");
    const find = (hay) => want.find((w) => contains(hay, w));
    const inText = find(norm(text));
    if (!shown) return inText ? { pass: true, reason: `${label} bate com ${quote(inText)} no texto` } : { pass: null, unknown: label };
    const inField = find(norm(shown));
    if (inField) return { pass: true, reason: `${label} ${quote(shown)} bate com ${quote(inField)}` };
    return { pass: false, reason: `${label} ${quote(shown)} não bate com ${list.map(quote).join(", ")}` };
}

/** Avalia um objetivo. @returns {{ok: boolean, reasons: string[]}} */
export function matchObjective(o, x, { groupJid = "", text = "", now = new Date() } = {}) {
    if (!o.enabled) return { ok: false, reasons: ["objetivo desativado"] };
    const checks = [
        rulePast(x, now),
        ruleGroups(o, { groupJid }),
        ruleWeekdays(o, x),
        ruleWindow(o, x),
        ruleValue(o, x),
        ruleTerms("local", o.places, [x.local, x.cidade], text),
        ruleTerms("setor", o.sectors, [x.setor, x.especialidade], text),
    ];
    const reasons = [];
    let ok = true;
    for (const c of checks) {
        if (!c) continue;
        if (c.pass === null) {
            reasons.push(`${c.unknown} não informado`);
            if (o.requireAll) ok = false;
        } else {
            reasons.push(c.reason);
            if (!c.pass) ok = false;
        }
    }
    if (!reasons.length) reasons.push("objetivo sem restrições");
    return { ok, reasons };
}

/**
 * Avalia todos os objetivos. O primeiro que bate vence (`winner`).
 * @returns {{winner: object|null, results: {objectiveId:number, name:string, ok:boolean, reasons:string[]}[]}}
 */
export function matchAll(objectives, x, ctx) {
    const results = objectives.map((o) => ({ objectiveId: o.id, name: o.name, ...matchObjective(o, x, ctx) }));
    return { winner: results.find((r) => r.ok) ?? null, results };
}

/** Intervalo absoluto em minutos ({s, e}) de {data, inicio, fim}; null sem data ou horário completo. */
function interval(x) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(x?.data ?? "");
    const a = toMinutes(x?.inicio);
    const b = toMinutes(x?.fim);
    if (!m || a == null || b == null) return null;
    const day = Date.UTC(+m[1], +m[2] - 1, +m[3]) / 60000;
    const s = day + a;
    return { s, e: s + (b > a ? b - a : b + 1440 - a) };
}

/** Dois plantões ({data, inicio, fim}) se sobrepõem? Sem data/horário em algum deles: false (não checa). */
export function overlaps(a, b) {
    const x = interval(a);
    const y = interval(b);
    return Boolean(x && y && x.s < y.e && y.s < x.e);
}
