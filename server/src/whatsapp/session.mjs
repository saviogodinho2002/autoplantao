// A sessão de verdade do WhatsApp (libzapitu-rf, fork do Baileys; não
// oficial). Fina de propósito: a decisão fica no sessionRules.mjs (testada);
// aqui é só abrir, reconectar e avisar o gerenciador (manager.mjs).
//
// - Login salvo em `authDir` (equivale ao login do WhatsApp: não compartilhar),
//   com gravação atômica (authState.mjs).
// - Até MAX_QR QRs por pedido de conexão; depois para e espera outro pedido
//   (apaga só se nunca houve login aqui).
// - Deslogado pelo celular (401/403): apaga o login e para.
// - Qualquer outra queda (inclusive o 515 logo depois de ler o QR): reconecta,
//   com o socket anterior desmontado e as gravações dele terminadas.
import fs from "node:fs";
// A lib é CommonJS: tudo vem do objeto padrão.
import wa from "libzapitu-rf";
import { phoneVariants } from "../pipeline/contact.mjs";
import { useAtomicAuthState } from "./authState.mjs";
import { afterClose, afterQr, createRetryCounter, createSentMessages, ignoreJid, WA_VERSION_URL, waVersion } from "./sessionRules.mjs";

const { makeWASocket, Browsers } = wa;
const MAX_BACKOFF_MS = 30_000;

const toGroup = (g) => ({ jid: g.id, name: g.subject ?? "" });

export function sessionFactory({ authDir, logger, log = console }) {
    const wipe = () => fs.rmSync(authDir, { recursive: true, force: true });

    return function openSession(events) {
        let sock = null;
        let saveCredsNow = null;
        // Gravações da sessão em andamento: o desligamento espera todas.
        const pending = new Set();
        const track = (promise) => {
            pending.add(promise);
            promise.finally(() => pending.delete(promise)).catch(() => {});
            return promise;
        };
        let closed = false;
        let qrCount = 0;
        let retries = 0;
        let hadLogin = false;
        // Entre conexões: o que foi enviado (pro celular pedir reenvio) e o contador de reenvios.
        const sent = createSentMessages();
        const retryCounter = createRetryCounter();

        const finish = ({ forget, qrExpired = false, loggedOut = false }) => {
            closed = true;
            try {
                sock?.end(undefined);
            } catch {}
            if (forget) wipe();
            events.onState({ state: "disconnected", qrExpired, loggedOut });
        };

        const fail = (e) => {
            log.error?.(`whatsapp: a sessão caiu sem volta: ${e?.message ?? e}`);
            finish({ forget: false });
        };

        async function start() {
            const { state, saveCreds, hadLogin: saved } = await useAtomicAuthState(authDir, { log });
            hadLogin ||= saved;
            const setKeys = state.keys.set.bind(state.keys);
            state.keys.set = (data) => track(setKeys(data));
            saveCredsNow = () => track(saveCreds());
            const version = await waVersion(async () => (await fetch(WA_VERSION_URL, { signal: AbortSignal.timeout(10_000) })).json());
            if (closed) return;

            sock = makeWASocket({
                auth: state,
                version,
                logger,
                browser: Browsers.ubuntu("AutoPlantão"),
                markOnlineOnConnect: false,
                syncFullHistory: false,
                shouldIgnoreJid: ignoreJid,
                getMessage: async (key) => sent.get(key),
                msgRetryCounterCache: retryCounter,
            });

            sock.ev.on("creds.update", () => saveCredsNow());

            sock.ev.on("connection.update", ({ connection, lastDisconnect, qr }) => {
                if (closed) return;

                if (qr) {
                    qrCount += 1;
                    const next = afterQr(qrCount, { hadLogin });
                    if (next === "forget") return finish({ forget: true, qrExpired: true });
                    if (next === "stop") {
                        log.warn?.("whatsapp: o login salvo pediu QR e ninguém leu; parei sem apagar o login.");
                        return finish({ forget: false, qrExpired: true });
                    }
                    events.onState({ state: "qr", qr });
                }

                if (connection === "open") {
                    qrCount = 0;
                    retries = 0;
                    events.onState({ state: "connected", me: sock.user?.id ?? null, lid: sock.user?.lid ?? null });
                }

                if (connection === "close") {
                    const code = lastDisconnect?.error?.output?.statusCode;
                    const reason = lastDisconnect?.error?.message ?? "sem motivo";
                    if (afterClose(code) === "forget") {
                        log.warn?.(`whatsapp: desconectado pelo celular (${code}: ${reason}); login apagado.`);
                        return finish({ forget: true, loggedOut: true });
                    }

                    retries += 1;
                    const wait = Math.min(MAX_BACKOFF_MS, 2000 * retries);
                    log.warn?.(`whatsapp: conexão caiu (${code ?? "sem código"}: ${reason}); reconectando em ${wait / 1000}s.`);
                    events.onState({ state: "connecting" });
                    const old = sock;
                    setTimeout(() => !closed && reconnect(old).catch(fail), wait);
                }
            });

            // Nomes de grupo novos ou alterados.
            sock.ev.on("groups.upsert", (list) => events.onGroups?.(list.map(toGroup)));
            sock.ev.on("groups.update", (list) => events.onGroups?.(list.filter((g) => g.subject).map(toGroup)));

            sock.ev.on("messages.upsert", ({ type, messages }) => {
                events.onMessages(type, messages).catch((e) => log.warn?.(`whatsapp: mensagem não tratada: ${e.message}`));
            });
        }

        /**
         * Como o Ticketz: desmonta o socket que caiu (listeners e conexão) e
         * espera as gravações de chave dele antes de reler o login, pra o
         * novo não abrir com sessão de criptografia atrasada.
         */
        async function reconnect(old) {
            try {
                old?.ev.removeAllListeners();
                old?.end(undefined);
            } catch {}
            await Promise.allSettled([...pending]);
            if (!closed) await start();
        }

        start().catch(fail);

        return {
            /** Envia texto; `quoted` = mensagem original ({key, message}) pra responder citando. */
            async sendText(jid, text, quoted) {
                if (!sock) throw new Error("WhatsApp não conectado.");
                const message = await sock.sendMessage(jid, { text }, quoted ? { quoted } : undefined);
                sent.add(message);
                return message?.key?.id ?? null;
            },
            /** JID do número no WhatsApp (tenta com e sem o nono dígito), ou null se não tem conta. Até 3 s. */
            async resolvePhone(phone) {
                if (!sock) throw new Error("WhatsApp não conectado.");
                const timeout = new Promise((_, reject) => setTimeout(() => reject(new Error("WhatsApp demorou para achar o número")), 3000).unref?.());
                const found = await Promise.race([sock.onWhatsApp(...phoneVariants(phone)), timeout]);
                return found?.find((r) => r.exists)?.jid ?? null;
            },
            /** Todos os grupos de que a conta participa: [{jid, name}]. */
            async listGroups() {
                if (!sock) throw new Error("WhatsApp não conectado.");
                const all = await sock.groupFetchAllParticipating();
                return Object.values(all).map(toGroup);
            },
            /** Desligar: para de receber, espera as gravações e grava o login uma última vez. */
            async close() {
                closed = true;
                try {
                    sock?.end(undefined);
                } catch {}
                await Promise.allSettled([...pending]);
                await saveCredsNow?.();
            },
            async logout() {
                closed = true;
                try {
                    await sock?.logout();
                } catch {}
                wipe();
            },
        };
    };
}
