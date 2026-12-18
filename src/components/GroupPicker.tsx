import { useEffect, useState } from "react";
import { monitorGroups, post, put } from "../api";
import { useLive } from "../live";
import type { Group } from "../types";
import Toggle from "./Toggle";

export const groupName = (g: Group) => g.name?.trim() || "Grupo sem nome";

export default function GroupPicker() {
  const { status, groups, setGroups, loadGroups, notify, online } = useLive();
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const wa = status?.whatsapp;

  useEffect(() => {
    loadGroups();
  }, [loadGroups, online, wa?.state]);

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

  const refresh = () => run(async () => setGroups(await post<Group[]>("/api/groups/refresh")));
  const monitor = async (g: Group, monitored: boolean) => {
    setGroups(groups.map((x) => (x.jid === g.jid ? { ...x, monitored } : x)));
    try {
      await put(`/api/groups/${encodeURIComponent(g.jid)}`, { monitored });
    } catch (e) {
      notify((e as Error).message);
      loadGroups();
    }
  };

  const needle = q.toLowerCase();
  const filtered = groups.filter((g) => groupName(g).toLowerCase().includes(needle));
  const allOn = filtered.length > 0 && filtered.every((g) => g.monitored);
  const marked = groups.filter((g) => g.monitored).length;

  const markAll = () =>
    run(async () => {
      setGroups(await monitorGroups(filtered.map((g) => g.jid), !allOn));
    });

  return (
    <div>
      <div className="toolbar">
        <p className="soft small" style={{ margin: 0 }}>{marked} grupo(s) marcado(s)</p>
        <div className="row">
          <input className="search" type="search" aria-label="Buscar grupo" placeholder="Buscar grupo…" value={q} onChange={(e) => setQ(e.target.value)} />
          <button type="button" className="btn" disabled={busy || filtered.length === 0} onClick={markAll}>
            {allOn ? "Desmarcar todos" : "Marcar todos"}
          </button>
          <button type="button" className="btn" disabled={busy || wa?.state !== "connected"} onClick={refresh}>Atualizar grupos</button>
        </div>
      </div>
      {filtered.length === 0 ? (
        <p className="soft">{groups.length === 0 ? "Nenhum grupo carregado. Conecte o WhatsApp e atualize a lista." : "Nenhum grupo encontrado."}</p>
      ) : (
        <ul className="group-list">
          {filtered.map((g) => (
            <li key={g.jid}>
              <span>{groupName(g)}</span>
              <span className="row">
                <span className="soft small">Monitorar</span>
                <Toggle checked={g.monitored} onChange={(v) => monitor(g, v)} label={`Monitorar ${groupName(g)}`} />
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
