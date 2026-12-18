import { useEffect, useState } from "react";
import { listModels } from "../api";
import { secLabel } from "../format";
import { useLive } from "../live";
import type { AiModel, Speed } from "../types";
import Chip from "./Chip";
import Toggle from "./Toggle";

export default function SpeedPicker({ showTurbo }: { showTurbo?: boolean }) {
  const { status, settings, updateSettings, online } = useLive();
  const [models, setModels] = useState<AiModel[]>([]);
  const ai = status?.ai;

  useEffect(() => {
    listModels().then(setModels).catch(() => {});
  }, [online, ai?.state, ai?.model]);

  const activeModel = models.find((m) => m.id === settings?.model);
  const avgMs = activeModel?.bench?.avgMs ?? ai?.avgMs ?? null;
  const avgText = avgMs != null ? secLabel(avgMs) : null;
  const speed: Speed = settings?.speed ?? "rapido";

  const speeds: { id: Speed; title: string; text: string; time: string; badge?: string }[] = [
    {
      id: "relampago",
      title: "⚡ Relâmpago",
      text: "Responde em menos de 1 segundo. O app lê dia, horário e valor direto da mensagem e já manda \"Eu pego\". A IA confere logo depois; se achar que não era bem o que você queria, te avisa.",
      time: "menos de 1 s",
    },
    {
      id: "rapido",
      title: "Rápido",
      badge: "Recomendado",
      text: "Responde na hora quando a mensagem é clara. Quando falta informação, a IA lê antes de responder.",
      time: `na hora, ou ${avgText ?? "tempo ainda não medido"} quando a IA precisa ler`,
    },
    {
      id: "cuidadoso",
      title: "Cuidadoso",
      text: "A IA lê toda mensagem antes de responder. Erra menos, demora mais.",
      time: avgText ? `${avgText} por mensagem` : "tempo ainda não medido",
    },
  ];

  return (
    <div>
      <div className="speed-grid" role="radiogroup" aria-label="Velocidade de resposta">
        {speeds.map((o) => (
          <button
            key={o.id}
            type="button"
            role="radio"
            aria-checked={speed === o.id}
            className={`speed-card${speed === o.id ? " on" : ""}`}
            disabled={!settings}
            onClick={() => updateSettings({ speed: o.id })}
          >
            <strong>{o.title}</strong>
            {o.badge && <span><Chip tone="lavender">{o.badge}</Chip></span>}
            <p>{o.text}</p>
            <span className="speed-time">Neste computador: {o.time}</span>
          </button>
        ))}
      </div>
      {showTurbo && (
        <div className="row">
          <Toggle checked={!!settings?.turbo} onChange={(v) => updateSettings({ turbo: v })} label="Modo turbo" />
          <div>
            <strong>Modo turbo</strong>
            <small className="soft" style={{ display: "block" }}>
              Usa toda a força do computador pra IA responder mais rápido. Outros programas podem ficar lentos enquanto chegam mensagens.
            </small>
          </div>
        </div>
      )}
    </div>
  );
}
