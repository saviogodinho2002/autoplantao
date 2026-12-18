import { useState } from "react";
import { post } from "../api";
import { useLive } from "../live";
import Chip from "./Chip";

export default function WhatsAppConnect() {
  const { status, notify, online } = useLive();
  const [busy, setBusy] = useState(false);
  const wa = status?.whatsapp;

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      notify((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const connect = () => run(() => post("/api/whatsapp/connect"));
  const logout = () => {
    if (!window.confirm("Desconectar o WhatsApp deste computador?")) return;
    run(() => post("/api/whatsapp/logout"));
  };

  return (
    <div>
      {(!wa || wa.state === "disconnected") && (
        <div className="stack-sm">
          {wa?.loggedOut && <p className="error-text" role="alert">O WhatsApp foi desconectado pelo celular. Clique em Conectar para ligar de novo.</p>}
          {wa?.qrExpired && <p className="error-text" role="alert">O QR expirou sem leitura. Clique em Conectar para gerar outro.</p>}
          <p className="soft">O WhatsApp não está conectado. Conecte para começar a monitorar seus grupos.</p>
          <div><button type="button" className="btn btn-primary" disabled={busy || !online} onClick={connect}>Conectar</button></div>
        </div>
      )}
      {wa?.state === "connecting" && <p className="soft">Conectando…</p>}
      {wa?.state === "qr" && (
        <div className="qr-wrap">
          {wa.qr ? <img className="qr" src={wa.qr} alt="QR code para conectar o WhatsApp" /> : <p className="soft">Gerando QR code…</p>}
          <ol className="steps">
            <li>Abra o WhatsApp no celular</li>
            <li>Toque em <strong>Dispositivos conectados</strong></li>
            <li>Toque em <strong>Conectar dispositivo</strong> e aponte a câmera para o QR</li>
          </ol>
        </div>
      )}
      {wa?.state === "connected" && (
        <div className="row between">
          <div>
            <Chip tone="mint">Conectado</Chip> <span className="soft">Número: <strong>{wa.me ?? "—"}</strong></span>
          </div>
          <button type="button" className="btn btn-danger" disabled={busy} onClick={logout}>Desconectar</button>
        </div>
      )}
    </div>
  );
}
