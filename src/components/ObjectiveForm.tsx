import { useEffect, useState } from "react";
import { post, put } from "../api";
import { WEEKDAYS_FULL, WEEKDAYS_LETTER } from "../format";
import { useLive } from "../live";
import type { ObjectiveInput } from "../types";
import TagInput from "./TagInput";

const SECTORS = ["UTI", "Pronto-socorro", "Enfermaria", "Centro cirúrgico", "Pediatria", "Clínica médica", "UPA"];

export const blankObjective = (): ObjectiveInput => ({
  name: "",
  enabled: true,
  weekdays: [],
  startTime: null,
  endTime: null,
  minValue: null,
  valueType: "total",
  places: [],
  sectors: [],
  groups: [],
  requireAll: false,
});

/** Converte "1500", "150,50" ou "1.500,00" em número; null se não for um número válido. */
export function parseMoney(text: string): number | null {
  const t = text.trim().replace(/^R\$\s*/i, "");
  if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(t)) return Number(t.replace(/\./g, "").replace(",", "."));
  if (/^\d+([.,]\d+)?$/.test(t)) return Number(t.replace(",", "."));
  return null;
}

export default function ObjectiveForm({
  initial,
  id,
  onSaved,
  onCancel,
  compact,
}: {
  initial: ObjectiveInput;
  id?: number | null;
  onSaved: (saved: ObjectiveInput) => void;
  onCancel?: () => void;
  compact?: boolean;
}) {
  const { groups, loadGroups, notify } = useLive();
  const [o, setO] = useState<ObjectiveInput>(initial);
  const [minText, setMinText] = useState(initial.minValue != null ? String(initial.minValue).replace(".", ",") : "");
  const [busy, setBusy] = useState(false);
  const [more, setMore] = useState(!compact);
  const monitored = groups.filter((g) => g.monitored);

  useEffect(() => {
    loadGroups();
  }, [loadGroups]);

  const set = <K extends keyof ObjectiveInput>(k: K, v: ObjectiveInput[K]) => setO((x) => ({ ...x, [k]: v }));
  const toggleDay = (d: number) => set("weekdays", o.weekdays.includes(d) ? o.weekdays.filter((x) => x !== d) : [...o.weekdays, d].sort());
  const toggleGroup = (j: string) => set("groups", o.groups.includes(j) ? o.groups.filter((x) => x !== j) : [...o.groups, j]);

  const minInvalid = minText.trim() !== "" && parseMoney(minText) == null;
  const noFilters =
    o.weekdays.length === 0 && !o.startTime && !o.endTime && minText.trim() === "" && o.places.length === 0 && o.sectors.length === 0 && o.groups.length === 0;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (minInvalid) return;
    const n = minText.trim() === "" ? null : parseMoney(minText);
    const data = { ...o, name: o.name.trim(), minValue: n };
    setBusy(true);
    try {
      if (id != null) await put(`/api/objectives/${id}`, data);
      else await post("/api/objectives", data);
      onSaved(data);
    } catch (err) {
      notify((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="form" onSubmit={submit}>
      <label className="field">
        <span>Nome</span>
        <input required value={o.name} onChange={(e) => set("name", e.target.value)} placeholder="Ex.: Fim de semana na UTI" />
      </label>

      <div className="field">
        <span>Dias da semana <small className="soft">(nenhum = qualquer dia)</small></span>
        <div className="seg-row">
          {WEEKDAYS_LETTER.map((l, d) => (
            <button
              type="button"
              key={d}
              className={`day-chip${o.weekdays.includes(d) ? " on" : ""}`}
              aria-pressed={o.weekdays.includes(d)}
              aria-label={WEEKDAYS_FULL[d]}
              onClick={() => toggleDay(d)}
            >
              {l}
            </button>
          ))}
        </div>
      </div>

      <div className="field">
        <span>Janela de horário <small className="soft">(opcional)</small></span>
        <div className="row">
          <input type="time" aria-label="Início" value={o.startTime ?? ""} onChange={(e) => set("startTime", e.target.value || null)} />
          <span className="soft">até</span>
          <input type="time" aria-label="Fim" value={o.endTime ?? ""} onChange={(e) => set("endTime", e.target.value || null)} />
        </div>
      </div>

      <div className="field">
        <span>Valor mínimo</span>
        <div className="row">
          <input
            inputMode="decimal"
            aria-label="Valor mínimo em reais"
            aria-invalid={minInvalid}
            placeholder="R$ 0,00"
            value={minText}
            onChange={(e) => setMinText(e.target.value)}
          />
          <div className="segmented" role="radiogroup" aria-label="Tipo de valor">
            {(["total", "hora"] as const).map((t) => (
              <button type="button" key={t} role="radio" aria-checked={o.valueType === t} className={o.valueType === t ? "on" : ""} onClick={() => set("valueType", t)}>
                {t === "total" ? "Total" : "Por hora"}
              </button>
            ))}
          </div>
        </div>
        {minInvalid && <small className="error-text" role="alert">Digite só números, ex.: 1500 ou 150,50</small>}
      </div>

      <div className="field">
        <span>Locais <small className="soft">(hospital ou cidade; vazio = qualquer)</small></span>
        <TagInput label="Locais" value={o.places} onChange={(v) => set("places", v)} placeholder="Digite e tecle Enter" />
      </div>

      {compact && !more && (
        <div><button type="button" className="link-btn" onClick={() => setMore(true)}>Mais opções</button></div>
      )}

      {more && (
        <>
          <div className="field">
            <span>Setores <small className="soft">(vazio = qualquer)</small></span>
            <TagInput label="Setores" value={o.sectors} onChange={(v) => set("sectors", v)} placeholder="Digite e tecle Enter" suggestions={SECTORS} />
          </div>

          <div className="field">
            <span>Grupos <small className="soft">(nenhum marcado = todos os monitorados)</small></span>
            {monitored.length === 0 ? (
              <p className="soft small">Nenhum grupo monitorado ainda. Escolha na aba WhatsApp.</p>
            ) : (
              <div className="checks">
                {monitored.map((g) => (
                  <label key={g.jid} className="check">
                    <input type="checkbox" checked={o.groups.includes(g.jid)} onChange={() => toggleGroup(g.jid)} />
                    {g.name?.trim() || "Grupo sem nome"}
                  </label>
                ))}
              </div>
            )}
          </div>

          <div className="field">
            <span>Quando a mensagem não disser tudo</span>
            <div className="segmented" role="radiogroup" aria-label="Quando a mensagem não disser tudo">
              <button type="button" role="radio" aria-checked={!o.requireAll} className={!o.requireAll ? "on" : ""} onClick={() => set("requireAll", false)}>
                Responder mesmo assim
              </button>
              <button type="button" role="radio" aria-checked={o.requireAll} className={o.requireAll ? "on" : ""} onClick={() => set("requireAll", true)}>
                Não responder
              </button>
            </div>
            <small className="soft">
              {o.requireAll
                ? "Só responde se a mensagem mostrar tudo o que você pediu acima (dia, horário, valor, local, setor). Se faltar algo — por exemplo, não diz o valor — não responde; a mensagem fica na Agenda como \"Incompatível\", com o que faltou."
                : "Se a mensagem não falar de algo que você pediu — por exemplo, não diz o valor — o app responde \"Eu pego\" do mesmo jeito, desde que o resto bata. Você confere o que faltou com quem ofereceu."}
            </small>
          </div>
        </>
      )}

      {noFilters && <p className="soft small">Sem filtros, o app aceita qualquer plantão.</p>}

      <div className="form-actions">
        {onCancel && <button type="button" className="btn" onClick={onCancel}>Cancelar</button>}
        <button type="submit" className="btn btn-primary" disabled={busy || !o.name.trim() || minInvalid}>
          {busy ? "Salvando…" : compact ? "Salvar objetivo" : "Salvar"}
        </button>
      </div>
    </form>
  );
}
