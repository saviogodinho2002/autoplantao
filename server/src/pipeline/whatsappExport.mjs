// Lê a conversa exportada do WhatsApp (.txt, Android e iPhone). Puro.
import { norm } from "./normalize.mjs";

const pad = (n) => String(n).padStart(2, "0");
const ANDROID = /^(\d{1,2})\/(\d{1,2})\/(\d{2,4}),?\s+(\d{1,2}):(\d{2})(?::(\d{2}))?(?:\s*[AaPp][Mm])?\s+-\s+(.*)$/;
const IPHONE = /^\[(\d{1,2})\/(\d{1,2})\/(\d{2,4}),?\s+(\d{1,2}):(\d{2})(?::(\d{2}))?(?:\s*[AaPp][Mm])?\]\s+(.*)$/;
const MARKS = /[‎‏‪-‬]/g;
const SKIP = /^(<?midia oculta>?|<?media omitted>?|(imagem|video|audio|figurinha|sticker|documento|gif) (ocultad[oa]|omitid[oa])|(esta mensagem foi apagada|voce apagou esta mensagem|mensagem apagada))$/;

function toIso(d, mo, y, h, mi, s) {
    const year = y.length === 2 ? 2000 + +y : +y;
    const date = new Date(year, +mo - 1, +d, +h, +mi, +(s ?? 0));
    if (Number.isNaN(date.getTime()) || date.getMonth() !== +mo - 1) return null;
    return `${year}-${pad(mo)}-${pad(d)}T${pad(h)}:${pad(mi)}:${pad(s ?? 0)}`;
}

/** @returns {{when: string|null, sender: string, text: string}[]} */
export function parseExport(txt) {
    const out = [];
    let cur = null;
    const flush = () => {
        if (cur) out.push({ ...cur, text: cur.text.trim() });
        cur = null;
    };
    for (const rawLine of String(txt ?? "").split(/\r?\n/)) {
        const line = rawLine.replace(MARKS, "");
        const m = ANDROID.exec(line) ?? IPHONE.exec(line);
        if (m) {
            flush();
            const body = m[7];
            const i = body.indexOf(": ");
            // Sem "Nome: " é mensagem de sistema (entrou, criptografia...).
            if (i > 0) cur = { when: toIso(m[1], m[2], m[3], m[4], m[5], m[6]), sender: body.slice(0, i).trim(), text: body.slice(i + 2) };
        } else if (cur) {
            cur.text += `\n${line}`;
        }
    }
    flush();
    return out.filter((x) => x.text && !SKIP.test(norm(x.text)));
}
