import { useEffect, useState } from "react";
import { downloadModel, get, listModels, post } from "../api";
import { useAutostart } from "../autostart";
import Chip from "../components/Chip";
import GroupPicker from "../components/GroupPicker";
import ObjectiveForm, { blankObjective } from "../components/ObjectiveForm";
import SpeedPicker from "../components/SpeedPicker";
import Toggle from "../components/Toggle";
import Verdict from "../components/Verdict";
import WhatsAppConnect from "../components/WhatsAppConnect";
import { fmtDate, memLabel, pctLabel, valueLabel, WEEKDAYS_FULL } from "../format";
import { useLive } from "../live";
import { askNotifyPermission } from "../notify";
import type { AiModel, AiTestResult, Objective, ObjectiveInput, SetupMissing } from "../types";

const TOTAL = 7;
const FALLBACK_MODEL = "qwen3.5-0.8b";

const MISSING_STEP: Record<SetupMissing, number> = { whatsapp: 2, groups: 3, objective: 4 };
const MISSING_LABEL: Record<SetupMissing, string> = {
  whatsapp: "Conectar o WhatsApp",
  groups: "Escolher os grupos",
  objective: "Criar um objetivo",
};

const hourLabel = (t: string): string => {
  const [h, m] = t.split(":");
  return `${Number(h)}h${m && m !== "00" ? m : ""}`;
};

function sampleOffer(o: Pick<ObjectiveInput, "weekdays" | "startTime" | "endTime" | "minValue" | "valueType" | "places" | "sectors">): string {
  const day = o.weekdays.length ? WEEKDAYS_FULL[[...o.weekdays].sort()[0]].toLowerCase() : "sábado";
  const start = hourLabel(o.startTime ?? "19:00");
  const end = hourLabel(o.endTime ?? "07:00");
  const base = o.minValue != null ? Math.ceil((o.minValue * 1.1) / 10) * 10 : 1500;
  const value = `R$ ${base.toLocaleString("pt-BR")}${o.minValue != null && o.valueType === "hora" ? "/h" : ""}`;
  const place = o.places[0] ?? "Hospital Central";
  const sector = o.sectors[0] ?? "UTI";
  return `Plantão ${sector} ${day} ${start} às ${end}, ${value} — ${place}`;
}

const SHORTCUTS: { label: string; patch: Partial<ObjectiveInput>; name: string }[] = [
  { label: "Fim de semana", name: "Fim de semana", patch: { weekdays: [0, 6], startTime: null, endTime: null } },
  { label: "Noturno", name: "Plantões noturnos", patch: { weekdays: [], startTime: "19:00", endTime: "07:00" } },
  { label: "Qualquer plantão", name: "Qualquer plantão", patch: { weekdays: [], startTime: null, endTime: null, minValue: null, places: [], sectors: [] } },
];

export default function BoasVindas() {
  const { status, groups, updateSettings, trySettings, notify } = useLive();
  const [step, setStep] = useState(1);
  const setup = status?.setup;
  const ai = status?.ai;
  const wa = status?.whatsapp;
  const connected = wa?.state === "connected";
  const marked = groups.filter((g) => g.monitored).length;

  const [models, setModels] = useState<AiModel[]>([]);
  useEffect(() => {
    listModels().then(setModels).catch(() => {});
  }, [ai?.state, ai?.model]);

  // passo 4
  const [initial, setInitial] = useState<ObjectiveInput>({ ...blankObjective(), name: "Meus plantões" });
  const [formKey, setFormKey] = useState(0);
  const [draft, setDraft] = useState<ObjectiveInput | null>(null);
  const [another, setAnother] = useState(false);
  const hasObjective = (setup?.objectives ?? 0) > 0 || draft != null;

  // passo 5
  const [mode, setMode] = useState<"auto" | "notify">("auto");
  const [reply, setReply] = useState(status?.settings.reply || "Eu pego");
  const [savingMode, setSavingMode] = useState(false);

  // passo 6
  const [testText, setTestText] = useState("");
  const [testing, setTesting] = useState(false);
  const [result, setResult] = useState<AiTestResult | null>(null);

  // passo 7
  const [notifyOn, setNotifyOn] = useState(false);
  const [autostart, toggleAutostart] = useAutostart();
  const [starting, setStarting] = useState(false);
  const [missing, setMissing] = useState<SetupMissing[] | null>(null);

  useEffect(() => {
    if (step !== 6 || testText) return;
    if (draft) {
      setTestText(sampleOffer(draft));
      return;
    }
    get<Objective[]>("/api/objectives")
      .then((l) => setTestText(sampleOffer(l.find((o) => o.enabled) ?? l[0] ?? blankObjective())))
      .catch(() => setTestText(sampleOffer(blankObjective())));
  }, [step, draft, testText]);

  const start = async () => {
    setStep(2);
    try {
      const list = models.length ? models : await listModels();
      setModels(list);
      const anyDownloaded = list.some((m) => m.downloaded);
      if (anyDownloaded || ai?.state === "downloading" || ai?.state === "ready" || ai?.state === "loading") return;
      const id = list.find((m) => m.recommendedHere)?.id ?? list.find((m) => m.recommended)?.id ?? FALLBACK_MODEL;
      await downloadModel(id);
    } catch (e) {
      notify((e as Error).message);
    }
  };

  const skipAll = () => updateSettings({ onboarded: true });

  const saveHow = async () => {
    setSavingMode(true);
    await updateSettings({ mode, reply: reply.trim() || "Eu pego" });
    setSavingMode(false);
    setStep(6);
  };

  const runTest = async () => {
    setTesting(true);
    setResult(null);
    try {
      setResult(await post<AiTestResult>("/api/ai/test", { text: testText }));
    } catch (e) {
      notify((e as Error).message);
    } finally {
      setTesting(false);
    }
  };

  const changeNotify = async (v: boolean) => {
    if (!v) return setNotifyOn(false);
    const ok = await askNotifyPermission();
    setNotifyOn(ok);
    if (!ok) notify("Não foi possível ativar os avisos. Libere as notificações nas configurações do computador.");
  };

  const turnOn = async () => {
    setStarting(true);
    setMissing(null);
    const r = await trySettings({ active: true, onboarded: true });
    setStarting(false);
    if (!r.ok) {
      if (r.missing?.length) setMissing(r.missing);
      else notify(r.error);
    }
  };

  const aiLine = (() => {
    const m = models.find((x) => x.id === ai?.model);
    if (setup?.ai === "ready" || ai?.state === "ready") return "IA pronta ✓";
    if (ai?.state === "error") return "Não deu para baixar a IA. Você pode tentar de novo na aba IA.";
    if (ai?.state === "downloading") return `Baixando a IA recomendada em segundo plano${m ? ` — ${memLabel(m.sizeMB)}` : ""} · ${pctLabel(ai.progress)}`;
    if (ai?.state === "loading") return "Preparando a IA…";
    return "A IA ainda não foi baixada. Você pode baixar na aba IA.";
  })();

  const back = () => setStep((s) => Math.max(1, s - 1));
  const next = () => setStep((s) => Math.min(TOTAL, s + 1));

  let canContinue = true;
  let skipLabel: string | null = null;
  if (step === 2) {
    canContinue = connected;
    if (!connected) skipLabel = "Pular este passo";
  } else if (step === 3) {
    canContinue = marked > 0;
    if (!connected && marked === 0) skipLabel = "Pular este passo";
  } else if (step === 4) {
    canContinue = hasObjective;
    if (!hasObjective) skipLabel = "Pular este passo";
  }

  const x = result?.extraction;
  const understood: [string, string | null][] = x
    ? [
        ["Dia", x.data ? fmtDate(x.data) : null],
        ["Horário", x.inicio || x.fim ? `${x.inicio ?? "?"} às ${x.fim ?? "?"}` : null],
        ["Valor", valueLabel(x.valor, x.valor_tipo)],
        ["Local", [x.local, x.cidade].filter(Boolean).join(", ") || null],
        ["Setor", x.setor ?? x.especialidade ?? null],
      ]
    : [];

  return (
    <div className="wizard-overlay" role="dialog" aria-modal="true" aria-label="Assistente de boas-vindas">
      <div className="wizard">
        <div className="wizard-head">
          <div className="soft small">Passo {step} de {TOTAL}</div>
          <div className="progress" role="progressbar" aria-valuemin={1} aria-valuemax={TOTAL} aria-valuenow={step}>
            <div style={{ width: `${(step / TOTAL) * 100}%` }} />
          </div>
        </div>

        <div className="wizard-body stack-sm">
          {step === 1 && (
            <>
              <h2>Bem-vindo ao AutoPlantão</h2>
              <p>O AutoPlantão lê os grupos de plantão do seu WhatsApp e responde "Eu pego" na hora quando aparece um plantão do jeito que você quer.</p>
              <ul className="steps">
                <li>Conecte seu WhatsApp</li>
                <li>Diga que plantões você quer</li>
                <li>O app responde por você, mais rápido que qualquer pessoa</li>
              </ul>
              <p className="soft">Leva uns 3 minutos.</p>
              <div><button type="button" className="btn btn-primary btn-lg" onClick={start}>Começar</button></div>
            </>
          )}

          {step === 2 && (
            <>
              <h2>Conecte o WhatsApp</h2>
              <WhatsAppConnect />
            </>
          )}

          {step === 3 && (
            <>
              <h2>Escolha os grupos</h2>
              <p className="soft">Marque só os grupos onde aparecem plantões. O app não lê os outros.</p>
              <GroupPicker />
            </>
          )}

          {step === 4 && (
            <>
              <h2>Que plantões você quer?</h2>
              {(setup?.objectives ?? 0) > 0 && !another ? (
                <div className="stack-sm">
                  <p><Chip tone="mint">Você já tem um objetivo. ✓</Chip></p>
                  <div className="row">
                    <button type="button" className="btn" onClick={() => setAnother(true)}>Criar outro</button>
                    <button type="button" className="btn btn-primary" onClick={next}>Continuar</button>
                  </div>
                </div>
              ) : (
                <>
                  <div className="row">
                    <span className="soft small">Atalhos:</span>
                    {SHORTCUTS.map((s) => (
                      <button
                        key={s.label}
                        type="button"
                        className="btn btn-sm"
                        onClick={() => {
                          setInitial({ ...blankObjective(), name: s.name, ...s.patch });
                          setFormKey((k) => k + 1);
                        }}
                      >
                        {s.label}
                      </button>
                    ))}
                  </div>
                  <ObjectiveForm
                    key={formKey}
                    compact
                    initial={initial}
                    onSaved={(o) => {
                      setDraft(o);
                      setTestText("");
                      setAnother(false);
                      next();
                    }}
                  />
                  <p className="soft small">Você pode criar outros objetivos depois, na aba Objetivos.</p>
                </>
              )}
            </>
          )}

          {step === 5 && (
            <>
              <h2>Como responder</h2>
              <div className="speed-grid" role="radiogroup" aria-label="Como responder">
                <button type="button" role="radio" aria-checked={mode === "auto"} className={`speed-card choice-card${mode === "auto" ? " on" : ""}`} onClick={() => setMode("auto")}>
                  <strong>Responder sozinho</strong>
                  <p>O app manda a resposta no grupo na hora. É o jeito de chegar primeiro. Para sua segurança, ele responde no máximo 6 vezes por hora.</p>
                </button>
                <button type="button" role="radio" aria-checked={mode === "notify"} className={`speed-card choice-card${mode === "notify" ? " on" : ""}`} onClick={() => setMode("notify")}>
                  <strong>Só avisar</strong>
                  <p>Você recebe um aviso na tela e toca em Pegar. Mais controle, mas pode chegar depois de outro colega.</p>
                </button>
              </div>
              <label className="field">
                <span>Texto da resposta</span>
                <input value={reply} onChange={(e) => setReply(e.target.value)} placeholder="Eu pego" />
                <small className="soft">Pode usar {"{data}"}, {"{horario}"} e {"{local}"}: o app troca pelos dados do plantão.</small>
              </label>
              <h3>Velocidade</h3>
              <SpeedPicker />
            </>
          )}

          {step === 6 && (
            <>
              <h2>Teste antes de ligar</h2>
              <p className="soft">Esta é uma oferta de exemplo, feita a partir do seu objetivo. Nada é enviado.</p>
              <textarea rows={4} aria-label="Mensagem de teste" value={testText} onChange={(e) => setTestText(e.target.value)} />
              <div>
                <button type="button" className="btn btn-primary" disabled={testing || !testText.trim()} onClick={runTest}>
                  {testing ? "Testando…" : "Testar"}
                </button>
              </div>
              {result && (
                <div className="test-result">
                  {result.verdict && <Verdict v={result.verdict} />}
                  <h4>O que entendemos</h4>
                  {x ? (
                    <ul className="understood">
                      {understood.map(([k, v]) => (
                        <li key={k}><strong>{k}:</strong> {v ?? <span className="soft">não identificado</span>}</li>
                      ))}
                    </ul>
                  ) : (
                    <p className="soft">Não parece oferta de plantão.</p>
                  )}
                </div>
              )}
              <p className="soft small">Mude a mensagem e teste de novo para ver quando o app não responderia.</p>
            </>
          )}

          {step === 7 && (
            <>
              <h2>Tudo pronto</h2>
              <ul className="checklist">
                <li className={setup?.whatsapp ? "done" : ""}><span className="check-icon">{setup?.whatsapp ? "✓" : "○"}</span><span className="check-label">WhatsApp conectado</span></li>
                <li className={(setup?.groups ?? 0) > 0 ? "done" : ""}><span className="check-icon">{(setup?.groups ?? 0) > 0 ? "✓" : "○"}</span><span className="check-label">{setup?.groups ?? marked} grupo(s) monitorado(s)</span></li>
                <li className={(setup?.objectives ?? 0) > 0 ? "done" : ""}><span className="check-icon">{(setup?.objectives ?? 0) > 0 ? "✓" : "○"}</span><span className="check-label">Objetivo criado</span></li>
                <li className={setup?.ai === "ready" ? "done" : ""}>
                  <span className="check-icon">{setup?.ai === "ready" ? "✓" : "○"}</span>
                  <span className="check-label">
                    {setup?.ai === "ready" ? "IA pronta" : setup?.ai === "downloading" ? `IA baixando ${pctLabel(ai?.progress)}` : "IA ainda não baixada"}
                    {setup?.ai !== "ready" && <small className="soft" style={{ display: "block" }}>Pode ligar mesmo assim: até a IA ficar pronta, o app lê dia, horário e valor direto da mensagem.</small>}
                  </span>
                </li>
              </ul>
              <div className="row"><Toggle checked={notifyOn} onChange={changeNotify} label="Avisos na tela" /><span>Avisos na tela</span></div>
              {autostart !== null && (
                <div className="row"><Toggle checked={autostart} onChange={toggleAutostart} label="Iniciar com o computador" /><span>Iniciar com o computador</span></div>
              )}
              <div className="banner">Fechar a janela não desliga o AutoPlantão: ele continua rodando no ícone perto do relógio.</div>
              {missing && (
                <div className="stack-sm" role="alert">
                  <p className="error-text">Ainda falta configurar:</p>
                  <div className="row">
                    {missing.map((m) => (
                      <button key={m} type="button" className="btn btn-sm" onClick={() => { setMissing(null); setStep(MISSING_STEP[m]); }}>
                        {MISSING_LABEL[m]}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              <div className="row">
                <button type="button" className="btn btn-primary btn-lg" disabled={starting} onClick={turnOn}>
                  {starting ? "Ligando…" : "Ligar o AutoPlantão"}
                </button>
                <button type="button" className="link-btn" onClick={skipAll}>Deixar pausado por enquanto</button>
              </div>
            </>
          )}
        </div>

        {step >= 2 && (
          <div className="wizard-foot">
            <button type="button" className="btn" onClick={back}>Voltar</button>
            <div className="row">
              {skipLabel && <button type="button" className="link-btn" onClick={next}>{skipLabel}</button>}
              {step < 7 && step !== 5 && step !== 6 && (
                <button type="button" className="btn btn-primary" disabled={!canContinue} onClick={next}>Continuar</button>
              )}
              {step === 5 && <button type="button" className="btn btn-primary" disabled={savingMode} onClick={saveHow}>Continuar</button>}
              {step === 6 && <button type="button" className="btn btn-primary" onClick={next}>Continuar</button>}
            </div>
          </div>
        )}

        {step >= 2 && <div className="wizard-ai" role="status">{aiLine}</div>}

        <div className="wizard-skip">
          <button type="button" className="link-btn" onClick={skipAll}>Pular, configuro depois</button>
        </div>
      </div>
    </div>
  );
}
