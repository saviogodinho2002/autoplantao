// Texto de uma mensagem do WhatsApp (puro, testável).

const WRAPPERS = ["ephemeralMessage", "viewOnceMessage", "viewOnceMessageV2", "viewOnceMessageV2Extension", "documentWithCaptionMessage"];

/** Tira os envelopes (efêmera, visualização única...) até chegar no conteúdo. */
export function unwrap(message) {
    let m = message;
    for (let i = 0; m && i < 5; i += 1) {
        const key = WRAPPERS.find((k) => m[k]?.message);
        if (!key) break;
        m = m[key].message;
    }
    return m ?? null;
}

/** conversation | extendedTextMessage.text | legenda de imagem/vídeo; "" se não houver. */
export function messageText(message) {
    const m = unwrap(message);
    if (!m) return "";
    return m.conversation || m.extendedTextMessage?.text || m.imageMessage?.caption || m.videoMessage?.caption || "";
}

/** Dígitos de um jid ("5511...:12@s.whatsapp.net" -> "5511..."). */
export const jidNumber = (jid) => String(jid ?? "").split("@")[0].split(":")[0];
