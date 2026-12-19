// Gerencia a sessão do WhatsApp: estado, QR, grupos e entrega das mensagens ao pipeline.
import fs from "node:fs";
import path from "node:path";
import wa from "libzapitu-rf";
import QRCode from "qrcode";
import { events } from "../events.mjs";
import { jidNumber, messageText, unwrap } from "./messageText.mjs";
import { sessionFactory } from "./session.mjs";

const { BufferJSON } = wa;

/** Serializa/desserializa key+message preservando Buffers (pra citar depois). */
export const encodeRaw = (raw) => JSON.stringify(raw, BufferJSON.replacer);
export const decodeRaw = (text) => JSON.parse(text, BufferJSON.reviver);

/**
 * Mensagem de grupo que interessa ao pipeline, ou null: grupo (@g.us) monitorado, não é minha,
 * não é resposta/citação de outra mensagem e tem texto.
 */
export function pickGroupMessage(m, db) {
    const jid = m.key?.remoteJid;
    if (!jid?.endsWith("@g.us") || m.key.fromMe) return null;
    const group = db.groups.get(jid);
    if (!group?.monitored) return null;
    if (unwrap(m.message)?.extendedTextMessage?.contextInfo?.quotedMessage) return null;
    const text = messageText(m.message);
    if (!text) return null;
    const ts = Number(m.messageTimestamp);
    return {
        groupJid: jid,
        groupName: group.name,
        sender: m.pushName || jidNumber(m.key.participant),
        text,
        raw: encodeRaw({ key: m.key, message: m.message }),
        receivedAt: new Date(ts ? ts * 1000 : Date.now()).toISOString(),
    };
}

/**
 * @param {{db: object, authDir: string, logger: object, log?: object, onMessage: (m: object) => Promise<void>|void, open?: Function}} deps
 * `open` troca a sessão real (testes).
 */
export function createManager({ db, authDir, logger, log = console, onMessage, open = sessionFactory({ authDir, logger, log }) }) {
    let session = null;
    const st = { state: "disconnected", qr: null, me: null, qrExpired: false, loggedOut: false };

    const set = (patch) => {
        Object.assign(st, patch);
        events.emit("status");
    };

    async function syncGroups() {
        try {
            for (const g of await session.listGroups()) db.groups.upsert(g.jid, g.name);
            events.emit("groups", db.groups.list());
        } catch (e) {
            log.warn?.(`whatsapp: não consegui listar os grupos: ${e.message}`);
        }
    }

    function handlers() {
        return {
            onState(s) {
                if (s.state === "disconnected") session = null;
                if (s.state === "qr") {
                    QRCode.toDataURL(s.qr, { margin: 1, width: 320 })
                        .then((qr) => st.state === "qr" && set({ qr }))
                        .catch(() => {});
                    return set({ state: "qr" });
                }
                set({
                    state: s.state,
                    qr: null,
                    qrExpired: s.state === "disconnected" && s.qrExpired === true,
                    loggedOut: s.state === "disconnected" && s.loggedOut === true,
                    me: s.state === "connected" ? jidNumber(s.me) || null : s.state === "connecting" ? st.me : null,
                });
                if (s.state === "connected") syncGroups();
            },
            onGroups(list) {
                for (const g of list) db.groups.upsert(g.jid, g.name);
                events.emit("groups", db.groups.list());
            },
            async onMessages(type, messages) {
                if (type !== "notify") return;
                for (const m of messages) {
                    const picked = pickGroupMessage(m, db);
                    if (picked) await onMessage(picked);
                }
            },
        };
    }

    return {
        status: () => ({ ...st }),

        connect() {
            if (session) return;
            set({ state: "connecting", qr: null, qrExpired: false, loggedOut: false });
            session = open(handlers());
        },

        async logout() {
            const s = session;
            session = null;
            await s?.logout();
            if (!s) fs.rmSync(authDir, { recursive: true, force: true });
            set({ state: "disconnected", qr: null, me: null, qrExpired: false, loggedOut: false });
        },

        async close() {
            const s = session;
            session = null;
            await s?.close();
        },

        /** Reabre sozinho se há login salvo. */
        autoConnect() {
            if (fs.existsSync(path.join(authDir, "creds.json"))) this.connect();
        },

        async refreshGroups() {
            if (session && st.state === "connected") await syncGroups();
            return db.groups.list();
        },

        sendText(jid, text, quoted) {
            if (!session) throw new Error("WhatsApp não conectado.");
            return session.sendText(jid, text, quoted);
        },

        resolvePhone(phone) {
            if (!session) throw new Error("WhatsApp não conectado.");
            return session.resolvePhone(phone);
        },
    };
}
