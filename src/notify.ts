import { isTauri } from "./api";
import { aiDoubt, extractionChips } from "./format";
import type { Proposal } from "./types";

const seen = new Map<number, string>();
const doubtSeen = new Map<number, boolean>();

export function shouldNotify(p: Proposal): boolean {
  if (p.status !== "respondida" && !(p.status === "pendente" && p.objectiveId != null)) return false;
  if (seen.get(p.id) === p.status) return false;
  seen.set(p.id, p.status);
  return true;
}

/** Pede permissão de notificação (desktop ou navegador). Devolve true se concedida. */
export async function askNotifyPermission(): Promise<boolean> {
  try {
    if (isTauri()) {
      const n = await import("@tauri-apps/plugin-notification");
      if (await n.isPermissionGranted()) return true;
      return (await n.requestPermission()) === "granted";
    }
    if (typeof Notification === "undefined") return false;
    if (Notification.permission === "default") return (await Notification.requestPermission()) === "granted";
    return Notification.permission === "granted";
  } catch {
    return false;
  }
}

async function send(title: string, body: string) {
  if (isTauri()) {
    const n = await import("@tauri-apps/plugin-notification");
    let ok = await n.isPermissionGranted();
    if (!ok) ok = (await n.requestPermission()) === "granted";
    if (ok) n.sendNotification({ title, body });
    return;
  }
  if (typeof Notification === "undefined") return;
  let perm = Notification.permission;
  if (perm === "default") perm = await Notification.requestPermission();
  if (perm === "granted") new Notification(title, { body });
}

export async function notifyProposal(p: Proposal): Promise<void> {
  try {
    const doubt = aiDoubt(p.reasons ?? []);
    const had = doubtSeen.get(p.id) ?? false;
    doubtSeen.set(p.id, doubt != null);
    if (doubt && !had) await send("A IA ficou em dúvida sobre um plantão que você pegou", doubt);
    if (!shouldNotify(p)) return;
    const title = p.status === "respondida" ? "Respondi 'Eu pego'" : "Plantão compatível — toque para pegar";
    const parts = [...extractionChips(p.extraction), p.groupName].filter(Boolean);
    await send(title, parts.join(" · "));
  } catch {
    /* ignora */
  }
}

export function markSeen(list: Proposal[]): void {
  for (const p of list) {
    if (!seen.has(p.id)) seen.set(p.id, p.status);
    if (!doubtSeen.has(p.id)) doubtSeen.set(p.id, aiDoubt(p.reasons ?? []) != null);
  }
}
