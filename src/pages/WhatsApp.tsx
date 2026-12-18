import { useState } from "react";
import { post } from "../api";
import GroupPicker, { groupName } from "../components/GroupPicker";
import WhatsAppConnect from "../components/WhatsAppConnect";
import { useLive } from "../live";
import ProposalCard from "../components/ProposalCard";
import type { Proposal } from "../types";

export default function WhatsApp() {
  const { status, groups, notify } = useLive();
  const [busy, setBusy] = useState(false);
  const [simGroup, setSimGroup] = useState("");
  const [simText, setSimText] = useState("");
  const [simResult, setSimResult] = useState<Proposal | null | undefined>(undefined);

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

  const simulate = () =>
    run(async () => {
      const g = groups.find((x) => x.jid === simGroup);
      setSimResult(
        await post<Proposal | null>("/api/dev/simulate", {
          text: simText,
          groupJid: g?.jid,
          groupName: g?.name ?? "Grupo de teste",
        }),
      );
    });

  return (
    <div className="stack">
      <section className="card">
        <h3>Conexão</h3>
        <WhatsAppConnect />
      </section>

      <section className="card">
        <h3>Grupos</h3>
        <GroupPicker />
      </section>

      {status?.dev && (
        <section className="card">
          <h3>Simular mensagem (desenvolvimento)</h3>
          <div className="form">
            <label className="field">
              <span>Grupo</span>
              <select value={simGroup} onChange={(e) => setSimGroup(e.target.value)}>
                <option value="">Grupo de teste</option>
                {groups.map((g) => <option key={g.jid} value={g.jid}>{groupName(g)}</option>)}
              </select>
            </label>
            <textarea rows={4} aria-label="Mensagem simulada" placeholder="Cole uma mensagem de plantão…" value={simText} onChange={(e) => setSimText(e.target.value)} />
            <div className="form-actions">
              <button type="button" className="btn btn-primary" disabled={busy || !simText.trim()} onClick={simulate}>
                {busy ? "Simulando…" : "Simular"}
              </button>
            </div>
            {simResult === null && <p className="soft">Ignorada (não parece proposta)</p>}
            {simResult && <ProposalCard proposal={simResult} onChanged={setSimResult} />}
          </div>
        </section>
      )}
    </div>
  );
}
