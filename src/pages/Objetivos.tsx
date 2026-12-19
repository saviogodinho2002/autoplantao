import { useCallback, useEffect, useState } from "react";
import { del, get, isTauri, put } from "../api";
import { useAutostart } from "../autostart";
import Chip from "../components/Chip";
import Modal from "../components/Modal";
import ObjectiveForm, { blankObjective } from "../components/ObjectiveForm";
import Toggle from "../components/Toggle";
import { objectiveSummary, SPEED_LABEL } from "../format";
import { useLive } from "../live";
import type { Objective, ObjectiveInput } from "../types";

export default function Objetivos() {
  const { settings, updateSettings, notify, online } = useLive();
  const [list, setList] = useState<Objective[]>([]);
  const [editing, setEditing] = useState<{ id: number | null; data: ObjectiveInput } | null>(null);
  const [reply, setReply] = useState("");
  const [delay, setDelay] = useState("0");
  const [maxHour, setMaxHour] = useState("6");
  const [autostart, toggleAutostart] = useAutostart();
  const [loaded, setLoaded] = useState(false);

  const load = useCallback(() => get<Objective[]>("/api/objectives").then(setList).catch(() => {}), []);
  useEffect(() => {
    load();
  }, [load, online]);

  useEffect(() => {
    if (settings && !loaded) {
      setReply(settings.reply);
      setDelay(String(Math.round(settings.delayMs / 1000)));
      setMaxHour(String(settings.maxPerHour));
      setLoaded(true);
    }
  }, [settings, loaded]);

  const saved = async () => {
    setEditing(null);
    await load();
  };

  const toggle = async (o: Objective, enabled: boolean) => {
    const { id, ...rest } = o;
    try {
      await put(`/api/objectives/${id}`, { ...rest, enabled });
      await load();
    } catch (e) {
      notify((e as Error).message);
    }
  };

  const remove = async (o: Objective) => {
    if (!window.confirm(`Excluir o objetivo "${o.name}"?`)) return;
    try {
      await del(`/api/objectives/${o.id}`);
      await load();
    } catch (e) {
      notify((e as Error).message);
    }
  };

  const saveReply = async () => {
    const s = Math.max(0, Number(delay.replace(",", ".")) || 0);
    const max = Math.max(0, Math.floor(Number(maxHour.replace(",", ".")) || 0));
    await updateSettings({ reply: reply.trim() || "Eu pego", delayMs: Math.round(s * 1000), maxPerHour: max });
    notify("Resposta salva", "ok");
  };

  const edit = (o: Objective) => {
    const { id, ...data } = o;
    setEditing({ id, data });
  };

  return (
    <div className="stack">
      <div className="toolbar">
        <p className="soft">Um plantão só é aceito se bater com pelo menos um objetivo ativo.</p>
        <button type="button" className="btn btn-primary" onClick={() => setEditing({ id: null, data: blankObjective() })}>
          + Novo objetivo
        </button>
      </div>

      {list.length === 0 ? (
        <section className="card empty">
          <h3>Nenhum objetivo ainda</h3>
          <p className="soft">Crie um objetivo com os dias, horários, valor e local que você aceita trabalhar.</p>
        </section>
      ) : (
        <div className="list">
          {list.map((o) => (
            <section key={o.id} className={`card objective${o.enabled ? "" : " disabled"}`}>
              <div className="objective-body">
                <h3>{o.name}</h3>
                <p className="soft">{objectiveSummary(o)}</p>
                <div className="chips">
                  {o.requireAll && <Chip tone="lavender">Só responde com dados completos</Chip>}
                  <Chip tone="sand">{o.groups.length ? `${o.groups.length} grupo(s)` : "Todos os grupos"}</Chip>
                </div>
              </div>
              <div className="objective-actions">
                <Toggle checked={o.enabled} onChange={(v) => toggle(o, v)} label={`Objetivo ${o.name} ativo`} />
                <button type="button" className="btn btn-sm" onClick={() => edit(o)}>Editar</button>
                <button type="button" className="btn btn-sm btn-danger" onClick={() => remove(o)}>Excluir</button>
              </div>
            </section>
          ))}
        </div>
      )}

      <section className="card">
        <h3>Resposta</h3>
        <div className="form">
          <label className="field">
            <span>Texto enviado ao grupo</span>
            <input value={reply} onChange={(e) => setReply(e.target.value)} placeholder="Eu pego" />
            <small className="soft">Pode usar {"{data}"}, {"{horario}"} e {"{local}"}: o app troca pelos dados do plantão.</small>
          </label>
          <label className="field">
            <span>Atraso antes de responder (segundos)</span>
            <input type="number" min={0} step={1} value={delay} onChange={(e) => setDelay(e.target.value)} />
          </label>
          <label className="field">
            <span>Limite de respostas por hora <small className="soft">(0 = sem limite)</small></span>
            <input type="number" min={0} step={1} value={maxHour} onChange={(e) => setMaxHour(e.target.value)} />
          </label>
          <div className="field">
            <span>Responder no privado quando a oferta pedir</span>
            <div className="row">
              <Toggle checked={settings?.privado ?? true} onChange={(v) => updateSettings({ privado: v })} label="Responder no privado quando a oferta pedir" />
            </div>
            <small className="soft">Se a mensagem disser "chama no pv" ou trouxer um número para contato, o app manda "{reply || "Eu pego"} o plantão de …, divulgado no grupo …" direto para a pessoa.</small>
          </div>
          <div className="field">
            <span>Velocidade de resposta</span>
            <p className="soft small">
              {SPEED_LABEL[settings?.speed ?? "rapido"]} — <a className="link-btn" href="#ia">mudar na aba IA</a>
            </p>
          </div>
          {isTauri() && autostart !== null && (
            <div className="field">
              <span>Iniciar com o computador</span>
              <div className="row">
                <Toggle checked={autostart} onChange={toggleAutostart} label="Iniciar com o computador" />
              </div>
            </div>
          )}
          <div className="form-actions">
            <button type="button" className="btn btn-primary" onClick={saveReply} disabled={!settings}>Salvar resposta</button>
          </div>
        </div>
      </section>

      {editing && (
        <Modal title={editing.data.name ? "Editar objetivo" : "Novo objetivo"} onClose={() => setEditing(null)}>
          <ObjectiveForm initial={editing.data} id={editing.id} onSaved={saved} onCancel={() => setEditing(null)} />
        </Modal>
      )}
    </div>
  );
}
