// Oferta que pede contato no privado: "chama no pv" ou um número com DDD ("manda msg no 91 98888-7777").
// Só regex: roda antes de responder e não pode atrasar o "Eu pego".
import { norm } from "./normalize.mjs";

// Celular/fixo com DDD, com ou sem +55, parênteses, espaços, ponto ou hífen; nada de dígito colado.
const PHONE = /(?<![\d/])(?:\+?\s*55[\s.-]*)?\(?\s*([1-9]{2})\s*\)?[\s.-]*(9?)[\s.-]*(\d{4})[\s.-]*(\d{4})(?![\d/])/g;
const WA_ME = /wa\.me\/(?:\+)?(\d{12,13})/i;
// Palavras que dizem "fale com este número" (evita pegar telefone de recepção ou CRM solto).
const CUE = /\b(chama|chamar|chame|manda|mandar|mande|mensagem|msg|contato|contatos|whats|whatsapp|wpp|zap|falar|fale|tratar|trate|interessad[oa]s?|ligar|ligue|informacoes|info)\b/;
const PV = /\b(pv|pvt|privado|inbox)\b/;
const CUE_WINDOW = 80;

/**
 * Pedido de contato no privado na mensagem, ou null.
 * @returns {{kind: "numero", phone: string} | {kind: "pv"} | null} `phone` = 55 + DDD + número, só dígitos
 */
export function detectContact(text) {
    const raw = String(text ?? "");
    const link = raw.match(WA_ME);
    if (link) return { kind: "numero", phone: link[1] };
    for (const m of raw.matchAll(PHONE)) {
        const around = norm(raw.slice(Math.max(0, m.index - CUE_WINDOW), m.index + m[0].length + 20));
        if (CUE.test(around)) return { kind: "numero", phone: `55${m[1]}${m[2]}${m[3]}${m[4]}` };
    }
    return PV.test(norm(raw)) ? { kind: "pv" } : null;
}

/** 5591988887777 -> (91) 98888-7777. */
export function formatPhone(phone) {
    const d = String(phone).replace(/^55/, "");
    const ddd = d.slice(0, 2);
    const rest = d.slice(2);
    return `(${ddd}) ${rest.slice(0, rest.length - 4)}-${rest.slice(-4)}`;
}

/** Variantes do número pro WhatsApp: com e sem o nono dígito (contas antigas ficaram sem ele). */
export function phoneVariants(phone) {
    const d = String(phone);
    if (d.length === 13 && d[4] === "9") return [d, d.slice(0, 4) + d.slice(5)];
    if (d.length === 12 && /[6-9]/.test(d[4])) return [d, `${d.slice(0, 4)}9${d.slice(4)}`];
    return [d];
}

/** JID sem o sufixo de aparelho ("5591...:12@s.whatsapp.net" -> "5591...@s.whatsapp.net"). */
export function bareJid(jid) {
    const [user, server] = String(jid).split("@");
    return `${user.split(":")[0]}@${server}`;
}
