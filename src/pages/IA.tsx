import { useCallback, useEffect, useRef, useState } from "react";
import { aiBench, aiSystem, deleteModel, get, post } from "../api";
import Chip from "../components/Chip";
import SpeedPicker from "../components/SpeedPicker";
import Verdict from "../components/Verdict";
import { BACKEND_LABEL, extractionChips, humanReason, memLabel, secLabel } from "../format";
import { useLive } from "../live";
import type { AiModel, AiSystem, AiTestResult, ImportResult } from "../types";

type ImportItem = ImportResult["results"][number];

function ImportRow({ r }: { r: ImportItem }) {
  const [open, setOpen] = useState(false);
  const long = r.text.length > 160;
  return (
    <li className="import-row">
      <div className="row between">
        <span className="soft small">{[r.when, r.sender].filter(Boolean).join(" · ")}</span>
        <Chip tone={r.wouldReply ? "mint" : "sand"}>{r.wouldReply ? "Responderia" : "Não"}</Chip>
      </div>
      <p className="import-text">{open || !long ? r.text : `${r.text.slice(0, 160)}…`}</p>
      {long && (
        <button type="button" className="link-btn" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? "Recolher" : "Expandir"}
        </button>
      )}
      <div className="chips">
        {r.objective && <Chip tone="lavender">{r.objective}</Chip>}
        {extractionChips(r.extraction).map((c, k) => <Chip key={k} tone="sky">{c}</Chip>)}
        <Chip tone="sand">{r.source === "ia" ? "IA" : "regras de texto"}</Chip>
      </div>
      {r.reasons.length > 0 && <ul className="reasons">{r.reasons.map((x, k) => <li key={k}>{humanReason(x)}</li>)}</ul>}
    </li>
  );
}

export default function IA() {
  const { status, settings, updateSettings, notify, online } = useLive();
  const [sys, setSys] = useState<AiSystem | null>(null);
  const [models, setModels] = useState<AiModel[]>([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<AiTestResult | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [useAi, setUseAi] = useState(false);
  const [impBusy, setImpBusy] = useState(false);
  const [imp, setImp] = useState<ImportResult | null>(null);
  const ai = status?.ai;

  const load = useCallback(() => get<AiModel[]>("/api/ai/models").then(setModels).catch(() => {}), []);
  useEffect(() => {
    load();
  }, [load, online, ai?.state, ai?.model]);

  useEffect(() => {
    aiSystem().then(setSys).catch(() => {});
  }, [online]);

  const benchRunning = !!ai?.bench;
  const wasBench = useRef(false);
  useEffect(() => {
    if (wasBench.current && !benchRunning) load();
    wasBench.current = benchRunning;
  }, [benchRunning, load]);

  const use = async (id: string) => {
    await updateSettings({ model: id });
  };

  const remove = async (m: AiModel) => {
    if (!window.confirm(`Apagar "${m.friendly}" deste computador? Você poderá baixar de novo depois.`)) return;
    try {
      setModels(await deleteModel(m.id));
    } catch (e) {
      notify((e as Error).message);
    }
  };

  const measure = async () => {
    try {
      await aiBench();
    } catch (e) {
      notify((e as Error).message);
    }
  };

  const choose = async (id: string) => {
    try {
      await post("/api/ai/download", { id });
    } catch (e) {
      notify((e as Error).message);
    }
  };

  const analyze = async () => {
    setBusy(true);
    setResult(null);
    try {
      setResult(await post<AiTestResult>("/api/ai/test", { text }));
    } catch (e) {
      notify((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const runImport = async () => {
    if (!file) return;
    setImpBusy(true);
    setImp(null);
    try {
      setImp(await post<ImportResult>("/api/ai/import", { text: await file.text(), useAi }));
    } catch (e) {
      notify((e as Error).message);
    } finally {
      setImpBusy(false);
    }
  };

  const sorted = [...models].sort((x, y) => x.sizeMB - y.sizeMB);
  const noneDownloaded = models.length > 0 && !models.some((m) => m.downloaded);
  const rec = models.find((m) => m.recommendedHere);

  const pctOf = (done: number, total: number) => (total > 0 ? Math.round((done / total) * 100) : 0);

  return (
    <div className="stack">
      <section className="card">
        <h3>Velocidade de resposta</h3>
        <p className="soft">
          A IA roda no seu computador e nada sai dele. Ela só lê os dados da mensagem (dia, horário, valor, local); quem decide se responde são as suas regras.
        </p>
        <SpeedPicker showTurbo />
      </section>

      {noneDownloaded && rec && (
        <section className="card">
          <h3>Comece aqui</h3>
          <p>
            Recomendado para este computador: <strong>{rec.friendly}</strong> — {memLabel(rec.sizeMB)} de download
          </p>
          <p className="soft small">{rec.profile}</p>
          {ai?.state === "downloading" && ai.model === rec.id && (
            <div className="progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pctOf(Math.round((ai.progress ?? 0) * 100), 100)}>
              <div style={{ width: `${Math.round((ai.progress ?? 0) * 100)}%` }} />
            </div>
          )}
          <div className="form-actions">
            <button type="button" className="btn btn-primary" disabled={ai?.state === "downloading"} onClick={() => choose(rec.id)}>
              {ai?.state === "downloading" && ai.model === rec.id ? `Baixando… ${Math.round((ai.progress ?? 0) * 100)}%` : "Baixar"}
            </button>
          </div>
        </section>
      )}

      <section className="card">
        <h3>Qual IA usar</h3>
        <p className="soft">
          Medir roda 43 mensagens de exemplo nesta máquina (leva de 10 segundos a alguns minutos) e mostra quanto tempo a IA leva e quanto acerta.
        </p>
        {ai?.state === "error" && (
          <div>
            <p className="error-text">Não foi possível abrir a IA. Tente apagar e baixar de novo.</p>
            {ai.error && <p className="tech">{ai.error}</p>}
          </div>
        )}
        <div>
          {sorted.map((m) => {
            const active = settings?.model === m.id;
            const downloading = ai?.state === "downloading" && ai.model === m.id;
            const pct = Math.round((ai?.progress ?? 0) * 100);
            const bench = ai?.bench;
            return (
              <div key={m.id} className="ai-model">
                <div className="model-info">
                  <strong>{m.friendly}</strong>
                  <div className="chips">
                    {active && <Chip tone="mint">Em uso</Chip>}
                    {m.recommendedHere && <Chip tone="lavender">Recomendado para este computador</Chip>}
                    {!m.fits && <Chip tone="peach">Seu computador tem pouca memória para este</Chip>}
                  </div>
                  <p className="soft">{m.profile}</p>
                  <p className="small">Download: {memLabel(m.sizeMB)} · Usa ~{memLabel(m.ramMB)} de memória</p>
                  {m.bench && (
                    <p className="small">
                      {secLabel(m.bench.avgMs)} por mensagem neste computador · acertou {m.bench.ok} de {m.bench.total} mensagens de teste
                    </p>
                  )}
                  <span className="tech">{m.label} · Licença: {m.license}</span>
                  {downloading && (
                    <div className="progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
                      <div style={{ width: `${pct}%` }} />
                    </div>
                  )}
                  {active && bench && (
                    <>
                      <p className="small">Medindo… {bench.done} de {bench.total}</p>
                      <div className="progress" role="progressbar" aria-valuemin={0} aria-valuemax={bench.total} aria-valuenow={bench.done}>
                        <div style={{ width: `${pctOf(bench.done, bench.total)}%` }} />
                      </div>
                    </>
                  )}
                </div>
                <div className="ai-model-actions">
                  {!m.downloaded && (
                    <button type="button" className="btn btn-primary" disabled={ai?.state === "downloading"} onClick={() => choose(m.id)}>
                      {downloading ? `Baixando… ${pct}%` : "Baixar"}
                    </button>
                  )}
                  {m.downloaded && !active && (
                    <>
                      <button type="button" className="btn" onClick={() => use(m.id)}>Usar</button>
                      <button type="button" className="btn btn-danger" onClick={() => remove(m)}>Apagar</button>
                    </>
                  )}
                  {active && m.downloaded && ai?.state === "ready" && (
                    <button type="button" className="btn" disabled={benchRunning} onClick={measure}>
                      Medir velocidade e acerto
                    </button>
                  )}
                </div>
              </div>
            );
          })}
          {models.length === 0 && <p className="soft">Nenhuma IA disponível.</p>}
        </div>
      </section>

      <section className="card">
        <h3>Testar mensagem</h3>
        <div className="form">
          <textarea rows={5} aria-label="Mensagem para testar" placeholder="Cole aqui uma mensagem de plantão…" value={text} onChange={(e) => setText(e.target.value)} />
          <div className="form-actions">
            <button type="button" className="btn btn-primary" disabled={busy || !text.trim()} onClick={analyze}>
              {busy ? "Analisando…" : "Analisar"}
            </button>
          </div>
        </div>
        {result && (
          <div className="test-result">
            {result.verdict && <Verdict v={result.verdict} />}
            <div className="chips">
              <Chip tone={result.prefilter ? "mint" : "sand"}>{result.prefilter ? "Parece oferta de plantão" : "Não parece oferta de plantão"}</Chip>
              {result.source && <Chip tone="sky">Lido por: {result.source === "ia" ? "IA" : "regras de texto"}</Chip>}
            </div>
            {result.extraction && (
              <div>
                <h4>O que entendemos</h4>
                <div className="chips">
                  {extractionChips(result.extraction).map((c, i) => <Chip key={i} tone="sky">{c}</Chip>)}
                  <Chip tone={result.extraction.eh_proposta ? "mint" : "sand"}>
                    {result.extraction.eh_proposta ? `É oferta de plantão? Sim (certeza ${Math.round(result.extraction.confianca * 100)}%)` : "É oferta de plantão? Não"}
                  </Chip>
                </div>
              </div>
            )}
            {result.matches.length > 0 && (
              <div>
                <h4>Objetivos</h4>
                <ul className="match-list">
                  {result.matches.map((m) => (
                    <li key={m.objectiveId}>
                      <Chip tone={m.ok ? "mint" : "sand"}>{m.ok ? "OK" : "Não"}</Chip> <strong>{m.name}</strong>
                      {m.reasons.length > 0 && (
                        <ul className="reasons">{m.reasons.map((r, i) => <li key={i}>{humanReason(r)}</li>)}</ul>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
      </section>

      <section className="card">
        <h3>Testar com conversa exportada</h3>
        <p className="soft">No WhatsApp: grupo › Mais › Exportar conversa › Sem mídia. Envie o .txt aqui; nada é enviado.</p>
        <div className="form">
          <input type="file" accept=".txt,text/plain" aria-label="Arquivo da conversa exportada" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
          <label className="check">
            <input type="checkbox" checked={useAi} onChange={(e) => setUseAi(e.target.checked)} />
            Usar IA (mais lento, até 30 mensagens)
          </label>
          <div className="form-actions">
            <button type="button" className="btn btn-primary" disabled={impBusy || !file} onClick={runImport}>
              {impBusy ? "Analisando…" : "Analisar"}
            </button>
          </div>
        </div>
        {imp && (
          <div className="test-result">
            <p>
              <strong>{imp.total} mensagens, {imp.candidates} candidatas, {imp.results.filter((r) => r.wouldReply).length} teria respondido</strong>
            </p>
            <ul className="match-list">
              {imp.results.map((r, k) => <ImportRow key={k} r={r} />)}
            </ul>
          </div>
        )}
      </section>
      {sys && (
        <p className="soft small">
          Este computador: {memLabel(sys.ramMB)} de memória
          {sys.backend ? `, IA no ${sys.backend === "cpu" ? "processador" : "placa de vídeo"}` : ""}
          <span className="tech"> · {sys.cores} núcleos{sys.backend ? ` · ${BACKEND_LABEL[sys.backend] ?? sys.backend}` : ""}</span>
        </p>
      )}
    </div>
  );
}
