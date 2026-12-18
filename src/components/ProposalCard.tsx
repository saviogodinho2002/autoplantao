import { useState } from "react";
import { post } from "../api";
import { AI_DOUBT_PREFIX, extractionChips, fmtReceived, humanReason, STATUS_LABEL, STATUS_TONE } from "../format";
import { useLive } from "../live";
import type { Proposal } from "../types";
import Chip from "./Chip";

export default function ProposalCard({ proposal: p, onChanged }: { proposal: Proposal; onChanged?: (p: Proposal) => void }) {
  const { notify } = useLive();
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const chips = extractionChips(p.extraction);
  const canTake = p.status === "pendente" || p.status === "incompativel";

  const take = async () => {
    setBusy(true);
    try {
      const np = await post<Proposal>(`/api/proposals/${p.id}/take`);
      onChanged?.(np);
      notify("Resposta enviada", "ok");
    } catch (e) {
      notify((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <article className={`proposal proposal-${STATUS_TONE[p.status]}`}>
      <header className="proposal-head">
        <div>
          <strong>{p.groupName?.trim() || "Grupo sem nome"}</strong>
          <span className="soft small"> · {fmtReceived(p.receivedAt)}</span>
        </div>
        <Chip tone={STATUS_TONE[p.status]}>{STATUS_LABEL[p.status]}</Chip>
      </header>
      {chips.length > 0 && (
        <div className="chips">
          {chips.map((c, i) => (
            <Chip key={i} tone="sky">
              {c}
            </Chip>
          ))}
        </div>
      )}
      {p.reasons.length > 0 && (
        <ul className="reasons">
          {p.reasons.map((r, i) => (
            <li key={i} className={r.startsWith(AI_DOUBT_PREFIX) ? "reason-peach" : undefined}>{humanReason(r)}</li>
          ))}
        </ul>
      )}
      <div className="proposal-actions">
        <button type="button" className="link-btn" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? "Ocultar mensagem" : "Ver mensagem original"}
        </button>
        {canTake && (
          <button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={take}>
            {busy ? "Enviando…" : "Pegar agora"}
          </button>
        )}
      </div>
      {open && <pre className="original">{p.text}</pre>}
    </article>
  );
}
