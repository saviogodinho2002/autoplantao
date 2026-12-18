import type { AiModel, AiSystem, Group, Proposal, Status } from "./types";

const BASE: string = window.__AUTOPLANTAO__?.apiBase ?? import.meta.env.VITE_API_BASE ?? "";
const TOKEN: string | undefined = window.__AUTOPLANTAO__?.token;

export const isTauri = (): boolean => "__TAURI_INTERNALS__" in window;

export class ApiError extends Error {
  status: number;
  data: unknown;
  constructor(message: string, status: number, data: unknown) {
    super(message);
    this.status = status;
    this.data = data;
  }
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${BASE}${path}`, {
      method,
      headers: {
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
        ...(TOKEN ? { Authorization: `Bearer ${TOKEN}` } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new Error("Servidor local indisponível");
  }
  let data: unknown = null;
  const text = await res.text();
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }
  if (!res.ok) {
    const msg = (data as { error?: string } | null)?.error;
    throw new ApiError(msg || `Erro ${res.status}`, res.status, data);
  }
  return data as T;
}

export const get = <T,>(path: string) => request<T>("GET", path);
export const post = <T,>(path: string, body?: unknown) => request<T>("POST", path, body ?? {});
export const put = <T,>(path: string, body?: unknown) => request<T>("PUT", path, body ?? {});
export const del = <T,>(path: string) => request<T>("DELETE", path);

export type EventHandlers = {
  status?: (s: Status) => void;
  proposal?: (p: Proposal) => void;
  groups?: (g: Group[]) => void;
  open?: () => void;
  error?: () => void;
};

export function subscribeEvents(h: EventHandlers): () => void {
  let es: EventSource | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let stopped = false;

  const parse = <T,>(ev: MessageEvent, fn?: (v: T) => void) => {
    if (!fn) return;
    try {
      fn(JSON.parse(ev.data) as T);
    } catch {
      /* ignora payload inválido */
    }
  };

  const connect = () => {
    if (stopped) return;
    es = new EventSource(`${BASE}/api/events${TOKEN ? `?token=${encodeURIComponent(TOKEN)}` : ""}`);
    es.onopen = () => h.open?.();
    es.addEventListener("status", (e) => parse<Status>(e as MessageEvent, h.status));
    es.addEventListener("proposal", (e) => parse<Proposal>(e as MessageEvent, h.proposal));
    es.addEventListener("groups", (e) => parse<Group[]>(e as MessageEvent, h.groups));
    es.onerror = () => {
      h.error?.();
      if (es && es.readyState === EventSource.CLOSED) {
        es.close();
        if (!stopped) timer = setTimeout(connect, 3000);
      }
    };
  };
  connect();

  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
    es?.close();
  };
}

export const aiSystem = () => get<AiSystem>("/api/ai/system");
export const aiBench = () => post<unknown>("/api/ai/bench");
export const deleteModel = (id: string) => del<AiModel[]>(`/api/ai/models/${encodeURIComponent(id)}`);
export const monitorGroups = (jids: string[], monitored: boolean) => put<Group[]>("/api/groups/monitor", { jids, monitored });
export const listModels = () => get<AiModel[]>("/api/ai/models");
export const downloadModel = (id: string) => post<unknown>("/api/ai/download", { id });
