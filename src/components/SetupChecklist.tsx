import { useLive } from "../live";
import { pctLabel } from "../format";
import Chip from "./Chip";

const go = (hash: string, after?: () => void) => {
  window.location.hash = hash;
  after?.();
};

export default function SetupChecklist({ onNavigate }: { onNavigate?: () => void }) {
  const { status, updateSettings } = useLive();
  const setup = status?.setup;
  if (!setup) return null;

  const items: { ok: boolean; label: string; hash: string }[] = [
    { ok: setup.whatsapp, label: "Conectar o WhatsApp", hash: "whatsapp" },
    { ok: setup.groups > 0, label: `Escolher os grupos (${setup.groups} marcado${setup.groups === 1 ? "" : "s"})`, hash: "whatsapp" },
    { ok: setup.objectives > 0, label: "Criar um objetivo", hash: "objetivos" },
  ];
  const ai = status?.ai;
  const aiText =
    setup.ai === "ready" ? "IA: pronta"
    : setup.ai === "downloading" ? `IA: baixando ${pctLabel(ai?.progress)}`
    : "IA: não baixada (opcional — sem ela o app lê só dia, horário e valor)";

  return (
    <div>
      <ul className="checklist">
        {items.map((it) => (
          <li key={it.label} className={it.ok ? "done" : ""}>
            <span className="check-icon" aria-hidden="true">{it.ok ? "✓" : "○"}</span>
            <span className="check-label">{it.label}</span>
            {it.ok ? <Chip tone="mint">Feito</Chip> : <button type="button" className="btn btn-sm" onClick={() => go(it.hash, onNavigate)}>Fazer agora</button>}
          </li>
        ))}
        <li className={setup.ai === "ready" ? "done" : ""}>
          <span className="check-icon" aria-hidden="true">{setup.ai === "ready" ? "✓" : "○"}</span>
          <span className="check-label">{aiText}</span>
          {setup.ai !== "ready" && <button type="button" className="btn btn-sm" onClick={() => go("ia", onNavigate)}>Ver</button>}
        </li>
      </ul>
      <button
        type="button"
        className="link-btn"
        onClick={() => {
          updateSettings({ onboarded: false });
          onNavigate?.();
        }}
      >
        Abrir o assistente de novo
      </button>
    </div>
  );
}
