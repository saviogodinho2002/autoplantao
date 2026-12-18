import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ApiError, get, isTauri, put, subscribeEvents } from "./api";
import { markSeen, notifyProposal } from "./notify";
import type { Group, Proposal, Settings, SetupMissing, Status } from "./types";

type Toast = { id: number; msg: string; tone: "error" | "ok" };

export type SettingsResult = { ok: true } | { ok: false; error: string; missing?: SetupMissing[] };

type Live = {
  online: boolean;
  status: Status | null;
  settings: Settings | null;
  recent: Proposal[];
  groups: Group[];
  tick: number;
  updateSettings: (p: Partial<Settings>) => Promise<void>;
  /** Como updateSettings, mas sem toast: devolve o resultado (inclui o que falta num 409). */
  trySettings: (p: Partial<Settings>) => Promise<SettingsResult>;
  loadGroups: () => Promise<void>;
  setGroups: (g: Group[]) => void;
  notify: (msg: string, tone?: "error" | "ok") => void;
};

const Ctx = createContext<Live | null>(null);

export function useLive(): Live {
  const v = useContext(Ctx);
  if (!v) throw new Error("useLive fora do LiveProvider");
  return v;
}

export function LiveProvider({ children }: { children: ReactNode }) {
  const [online, setOnline] = useState(false);
  const [status, setStatus] = useState<Status | null>(null);
  const [recent, setRecent] = useState<Proposal[]>([]);
  const [groups, setGroups] = useState<Group[]>([]);
  const [tick, setTick] = useState(0);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const toastId = useRef(0);
  const activeRef = useRef(false);
  const updateRef = useRef<(p: Partial<Settings>) => Promise<void>>(async () => {});
  activeRef.current = !!status?.settings.active;

  const notify = useCallback((msg: string, tone: "error" | "ok" = "error") => {
    const id = ++toastId.current;
    setToasts((t) => [...t, { id, msg, tone }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 4500);
  }, []);

  const loadGroups = useCallback(async () => {
    try {
      setGroups(await get<Group[]>("/api/groups"));
    } catch {
      /* offline */
    }
  }, []);

  useEffect(() => {
    let alive = true;
    const fetchStatus = async () => {
      try {
        const s = await get<Status>("/api/status");
        if (alive) {
          setStatus(s);
          setOnline(true);
        }
      } catch {
        if (alive) setOnline(false);
      }
    };
    const fetchRecent = async () => {
      try {
        const list = await get<Proposal[]>("/api/proposals?limit=20");
        markSeen(list);
        if (alive) {
          setRecent((r) => {
            const ids = new Set(list.map((x) => x.id));
            return [...list, ...r.filter((x) => !ids.has(x.id))]
              .sort((a, b) => b.receivedAt.localeCompare(a.receivedAt) || b.id - a.id)
              .slice(0, 20);
          });
        }
      } catch {
        /* offline */
      }
    };
    fetchStatus();
    fetchRecent();
    const unsub = subscribeEvents({
      open: () => {
        setOnline(true);
        fetchStatus();
        fetchRecent();
        setTick((t) => t + 1);
      },
      error: () => setOnline(false),
      status: (s) => {
        setStatus(s);
        setOnline(true);
      },
      proposal: (p) => {
        notifyProposal(p);
        setRecent((r) => [p, ...r.filter((x) => x.id !== p.id)].slice(0, 20));
        setTick((t) => t + 1);
      },
      groups: (g) => setGroups(g),
    });
    return () => {
      alive = false;
      unsub();
    };
  }, []);

  const trySettings = useCallback(async (p: Partial<Settings>): Promise<SettingsResult> => {
    try {
      const s = await put<Settings>("/api/settings", p);
      setStatus((st) => (st ? { ...st, settings: s } : st));
      return { ok: true };
    } catch (e) {
      const missing = e instanceof ApiError ? (e.data as { missing?: SetupMissing[] } | null)?.missing : undefined;
      return { ok: false, error: (e as Error).message, missing };
    }
  }, []);

  const updateSettings = useCallback(
    async (p: Partial<Settings>) => {
      const r = await trySettings(p);
      if (!r.ok) notify(r.error);
    },
    [notify, trySettings],
  );

  updateRef.current = updateSettings;

  useEffect(() => {
    if (!isTauri()) return;
    let un: (() => void) | undefined;
    let gone = false;
    import("@tauri-apps/api/event")
      .then(({ listen }) => listen("tray-toggle-active", () => updateRef.current({ active: !activeRef.current })))
      .then((u) => {
        if (gone) u();
        else un = u;
      })
      .catch(() => {});
    return () => {
      gone = true;
      un?.();
    };
  }, []);

  const value = useMemo<Live>(
    () => ({
      online,
      status,
      settings: status?.settings ?? null,
      recent,
      groups,
      tick,
      updateSettings,
      trySettings,
      loadGroups,
      setGroups,
      notify,
    }),
    [online, status, recent, groups, tick, updateSettings, trySettings, loadGroups, notify],
  );

  return (
    <Ctx.Provider value={value}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast toast-${t.tone}`}>
            {t.msg}
          </div>
        ))}
      </div>
    </Ctx.Provider>
  );
}
