import { useEffect, useState } from "react";
import { isTauri } from "./api";
import { useLive } from "./live";

/** Estado do "Iniciar com o computador" (só no app desktop; null = indisponível). */
export function useAutostart(): [boolean | null, (v: boolean) => Promise<void>] {
  const { notify } = useLive();
  const [autostart, setAutostart] = useState<boolean | null>(null);

  useEffect(() => {
    if (!isTauri()) return;
    import("@tauri-apps/plugin-autostart")
      .then((m) => m.isEnabled())
      .then(setAutostart)
      .catch(() => {});
  }, []);

  const toggle = async (v: boolean) => {
    try {
      const m = await import("@tauri-apps/plugin-autostart");
      if (v) await m.enable();
      else await m.disable();
      setAutostart(await m.isEnabled());
    } catch (e) {
      notify((e as Error).message || "Não foi possível alterar a inicialização");
    }
  };

  return [autostart, toggle];
}
