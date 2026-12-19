export type Speed = "relampago" | "rapido" | "cuidadoso";

export type Settings = {
  active: boolean;
  mode: "auto" | "notify";
  reply: string;
  delayMs: number;
  model: string;
  speed: Speed;
  turbo: boolean;
  maxPerHour: number;
  privado: boolean;
  onboarded: boolean;
};

export type Objective = {
  id: number;
  name: string;
  enabled: boolean;
  weekdays: number[];
  startTime: string | null;
  endTime: string | null;
  minValue: number | null;
  valueType: "total" | "hora";
  places: string[];
  sectors: string[];
  groups: string[];
  requireAll: boolean;
};

export type ObjectiveInput = Omit<Objective, "id">;

export type Extraction = {
  eh_proposta: boolean;
  confianca: number;
  data: string | null;
  inicio: string | null;
  fim: string | null;
  duracao_h: number | null;
  valor: number | null;
  valor_tipo: "total" | "hora" | null;
  local: string | null;
  cidade: string | null;
  setor: string | null;
  especialidade: string | null;
  obs: string | null;
};

export type ProposalStatus = "incompativel" | "pendente" | "respondida" | "falhou";

export type Proposal = {
  id: number;
  receivedAt: string;
  groupJid: string;
  groupName: string;
  sender: string;
  text: string;
  extraction: Extraction;
  source: "ia" | "regex";
  date: string | null;
  status: ProposalStatus;
  objectiveId: number | null;
  reasons: string[];
  repliedAt: string | null;
};

export type Group = { jid: string; name: string; monitored: boolean };

export type AiBackend = "metal" | "vulkan" | "cuda" | "cpu";

export type Status = {
  whatsapp: {
    state: "disconnected" | "connecting" | "qr" | "connected";
    qr: string | null;
    me: string | null;
    qrExpired: boolean;
    loggedOut?: boolean;
  };
  ai: {
    model: string;
    state: "absent" | "downloading" | "loading" | "ready" | "error";
    progress: number | null;
    error: string | null;
    backend: AiBackend | null;
    avgMs: number | null;
    turbo: boolean;
    bench: { done: number; total: number } | null;
  };
  dev: boolean;
  settings: Settings;
  setup?: Setup;
};

export type SetupMissing = "whatsapp" | "groups" | "objective";

export type Setup = {
  whatsapp: boolean;
  groups: number;
  objectives: number;
  ai: "ready" | "downloading" | "absent";
  missing: SetupMissing[];
  ready: boolean;
};

export type AiBench = {
  avgMs: number;
  p90Ms: number;
  ok: number;
  total: number;
  accuracy: number;
  backend: AiBackend | null;
  turbo: boolean;
  measuredAt: string;
};

export type AiModel = {
  id: string;
  friendly: string;
  label: string;
  profile: string;
  sizeMB: number;
  ramMB: number;
  license: string;
  uri: string;
  recommended: boolean;
  downloaded: boolean;
  fits: boolean;
  recommendedHere: boolean;
  bench: AiBench | null;
};

export type AiSystem = { ramMB: number; freeRamMB: number; cores: number; backend: AiBackend | null };

export type Verdict = {
  wouldReply: boolean;
  kind: "reply" | "notify" | "no";
  text: string;
  reasons: string[];
};

export type AiTestResult = {
  verdict?: Verdict;
  prefilter: boolean;
  extraction: Extraction | null;
  source: "ia" | "regex" | null;
  matches: { objectiveId: number; name: string; ok: boolean; reasons: string[] }[];
};

export type ImportResult = {
  total: number;
  candidates: number;
  analyzed: number;
  results: {
    when: string | null;
    sender: string;
    text: string;
    extraction: Extraction;
    source: "ia" | "regex";
    wouldReply: boolean;
    objective: string | null;
    reasons: string[];
  }[];
};

declare global {
  interface Window {
    __AUTOPLANTAO__?: { apiBase: string; token: string };
  }
}
