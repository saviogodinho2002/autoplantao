// Veredito do teste de mensagem: o que o app faria, em linguagem simples. Puro: sem IO.
import { renderReply } from "./pipeline.mjs";

// Razões de match.mjs que reprovam um objetivo -> frase simples.
const FAIL = [
    [/fora dos grupos/, "a mensagem veio de um grupo que o objetivo não usa"],
    [/já passou/, "a data já passou"],
    [/fora dos dias aceitos/, "o dia não está entre os que você escolheu"],
    [/fora da janela/, "o horário está fora da sua janela"],
    [/abaixo do mínimo/, "o valor está abaixo do seu mínimo"],
    [/^local .*não bate/, "o local não está na sua lista"],
    [/^setor .*não bate/, "o setor não está na sua lista"],
    [/^horário não informado/, "a mensagem não diz o horário"],
    [/^valor não informado/, "a mensagem não diz o valor"],
    [/^duração/, "a mensagem não diz quanto tempo dura o plantão"],
    [/^dia da semana não informado/, "a mensagem não diz o dia"],
    [/^local não informado/, "a mensagem não diz o local"],
    [/^setor não informado/, "a mensagem não diz o setor"],
];

const failing = (reason) => FAIL.find(([re]) => re.test(reason)) ?? null;

/** Melhor objetivo que não bateu: o com menos razões de reprovação (empate: o primeiro). */
const closest = (results) => results.reduce((best, r) => (r.reasons.filter(failing).length < best.reasons.filter(failing).length ? r : best));

/**
 * @param {{prefilter: boolean, extraction: object|null}} analysis
 * @param {{results: {name: string, reasons: string[]}[], winner: object|null}} ev matchAll só dos objetivos ativos
 * @param {{mode: string, active: boolean, reply: string}} settings
 * @returns {{wouldReply: boolean, kind: "reply"|"notify"|"no", text: string, reasons: string[]}}
 */
export function buildVerdict(analysis, ev, settings) {
    const no = (text, reasons = []) => ({ wouldReply: false, kind: "no", text: `Não responderia: ${text}`, reasons });
    const { prefilter, extraction } = analysis;
    if (!prefilter || !extraction?.eh_proposta) return no("não parece uma oferta de plantão.");
    if (!ev.results.length) return no("você ainda não tem um objetivo ligado.", ["nenhum objetivo ativo"]);
    if (!ev.winner) {
        const best = closest(ev.results);
        const why = best.reasons.map(failing).find(Boolean)?.[1] ?? best.reasons[0] ?? "nenhum objetivo combinou";
        return no(`${why}.`, best.reasons);
    }
    if (settings.mode === "notify") return { wouldReply: false, kind: "notify", text: "Avisaria você para pegar (modo Só avisar).", reasons: ev.winner.reasons };
    const paused = settings.active ? "" : " (O app está pausado agora.)";
    return { wouldReply: true, kind: "reply", text: `Responderia "${renderReply(settings.reply, extraction)}" na hora.${paused}`, reasons: ev.winner.reasons };
}
