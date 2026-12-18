import { useEffect, useState } from "react";
import Chip from "./components/Chip";
import { LogoIcon, TabIcon } from "./components/Icons";
import Modal from "./components/Modal";
import SetupChecklist from "./components/SetupChecklist";
import Toggle from "./components/Toggle";
import { LiveProvider, useLive } from "./live";
import Agenda from "./pages/Agenda";
import BoasVindas from "./pages/BoasVindas";
import IA from "./pages/IA";
import Objetivos from "./pages/Objetivos";
import WhatsApp from "./pages/WhatsApp";
import { useTheme } from "./theme";
import { secLabel, SPEED_LABEL, type Tone } from "./format";

type Tab = "agenda" | "objetivos" | "whatsapp" | "ia";
const TABS: { id: Tab; label: string }[] = [
  { id: "agenda", label: "Agenda" },
  { id: "objetivos", label: "Objetivos" },
  { id: "whatsapp", label: "WhatsApp" },
  { id: "ia", label: "IA" },
];

function tabFromHash(): Tab {
  const h = window.location.hash.replace("#", "");
  return TABS.some((t) => t.id === h) ? (h as Tab) : "agenda";
}

function Shell() {
  const { online, status, settings, updateSettings } = useLive();
  const [tab, setTab] = useState<Tab>(tabFromHash);
  const [theme, toggleTheme] = useTheme();
  const [checklistOpen, setChecklistOpen] = useState<"falta" | "antes" | null>(null);
  const setup = status?.setup;
  const waDown = !!settings?.active && !!status && (status.whatsapp.loggedOut || status.whatsapp.state === "disconnected");

  useEffect(() => {
    const fn = () => setTab(tabFromHash());
    window.addEventListener("hashchange", fn);
    return () => window.removeEventListener("hashchange", fn);
  }, []);

  const go = (t: Tab) => {
    window.location.hash = t;
    setTab(t);
  };

  const wa = status?.whatsapp.state;
  const waChip: { tone: Tone; text: string } =
    wa === "connected" ? { tone: "mint", text: "WhatsApp conectado" }
    : wa === "qr" ? { tone: "peach", text: "WhatsApp: ler QR" }
    : wa === "connecting" ? { tone: "sky", text: "WhatsApp conectando…" }
    : { tone: "sand", text: "WhatsApp desconectado" };

  const ai = status?.ai;
  const aiChip: { tone: Tone; text: string } =
    ai?.state === "ready" ? { tone: "mint", text: `IA · ${SPEED_LABEL[status?.settings.speed ?? "rapido"]}${status?.settings.speed !== "relampago" && ai.avgMs != null ? ` · ${secLabel(ai.avgMs).replace("≈ ", "~")}` : ""}` }
    : ai?.state === "downloading" ? { tone: "sky", text: `IA baixando ${Math.round((ai.progress ?? 0) * 100)}%` }
    : ai?.state === "loading" ? { tone: "sky", text: "IA carregando…" }
    : ai?.state === "error" ? { tone: "rose", text: "IA com erro" }
    : { tone: "sand", text: "IA sem modelo" };

  return (
    <div className="app">
      <nav className="sidebar" aria-label="Principal">
        <div className="logo">
          <LogoIcon />
          <span>AutoPlantão</span>
        </div>
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            className={`nav-btn${tab === t.id ? " active" : ""}`}
            aria-current={tab === t.id ? "page" : undefined}
            onClick={() => go(t.id)}
          >
            <TabIcon name={t.id} />
            <span>{t.label}</span>
          </button>
        ))}
      </nav>
      <div className="content">
        {!online && <div className="banner" role="alert">Servidor local indisponível — tentando reconectar…</div>}
        {waDown && (
          <div className="banner" role="alert">
            {status?.whatsapp.loggedOut ? "O WhatsApp foi desconectado pelo celular." : "O WhatsApp está desconectado."} Conecte de novo para continuar pegando plantões. <a className="link-btn" href="#whatsapp">Ir para o WhatsApp</a>
          </div>
        )}
        <header className="topbar">
          <h1>{TABS.find((t) => t.id === tab)?.label}</h1>
          <div className="topbar-right">
            {setup && !setup.ready && (
              <button type="button" className="chip-btn" onClick={() => setChecklistOpen("falta")}>
                <Chip tone="peach">Falta configurar ({setup.missing.length})</Chip>
              </button>
            )}
            <Chip tone={waChip.tone}>{waChip.text}</Chip>
            <Chip tone={aiChip.tone}>{aiChip.text}</Chip>
            <div className="segmented" role="radiogroup" aria-label="Modo de resposta">
              <button type="button" role="radio" aria-checked={settings?.mode === "auto"} className={settings?.mode === "auto" ? "on" : ""} disabled={!settings} onClick={() => updateSettings({ mode: "auto" })}>
                Responder sozinho
              </button>
              <button type="button" role="radio" aria-checked={settings?.mode === "notify"} className={settings?.mode === "notify" ? "on" : ""} disabled={!settings} onClick={() => updateSettings({ mode: "notify" })}>
                Só avisar
              </button>
            </div>
            <Toggle big checked={!!settings?.active} onChange={(v) => (v && setup && !setup.ready ? setChecklistOpen("antes") : updateSettings({ active: v }))} label="Ativar ou pausar" onText="Ativo" offText="Pausado" />
            <button type="button" className="icon-btn" aria-label={theme === "dark" ? "Usar tema claro" : "Usar tema escuro"} onClick={toggleTheme}>
              {theme === "dark" ? "☀" : "☾"}
            </button>
          </div>
        </header>
        <main className="page">
          {tab === "agenda" && <Agenda goTo={go} />}
          {tab === "objetivos" && <Objetivos />}
          {tab === "whatsapp" && <WhatsApp />}
          {tab === "ia" && <IA />}
        </main>
      </div>
      {checklistOpen && (
        <Modal title={checklistOpen === "antes" ? "Antes de ligar" : "Falta configurar"} onClose={() => setChecklistOpen(null)}>
          <SetupChecklist onNavigate={() => setChecklistOpen(null)} />
        </Modal>
      )}
      {settings?.onboarded === false && <BoasVindas />}
    </div>
  );
}

export default function App() {
  return (
    <LiveProvider>
      <Shell />
    </LiveProvider>
  );
}
