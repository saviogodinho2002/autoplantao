import { useEffect, useMemo, useState } from "react";
import { get } from "../api";
import Calendar, { gridStart } from "../components/Calendar";
import ProposalCard from "../components/ProposalCard";
import SetupChecklist from "../components/SetupChecklist";
import { fmtDateLong, ymd } from "../format";
import { useLive } from "../live";
import type { Proposal } from "../types";

function dayOf(p: Proposal): string {
  return p.date ?? ymd(new Date(p.receivedAt));
}

export default function Agenda(_props: { goTo?: (t: "objetivos" | "whatsapp") => void }) {
  const { tick, online, recent, status, settings } = useLive();
  const [month, setMonth] = useState(() => {
    const n = new Date();
    return new Date(n.getFullYear(), n.getMonth(), 1);
  });
  const [selected, setSelected] = useState(ymd(new Date()));
  const [items, setItems] = useState<Proposal[]>([]);

  const start = gridStart(month);
  const from = ymd(start);
  const to = ymd(new Date(start.getFullYear(), start.getMonth(), start.getDate() + 41));

  useEffect(() => {
    let alive = true;
    get<Proposal[]>(`/api/proposals?from=${from}&to=${to}`)
      .then((r) => alive && setItems(r))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [from, to, tick, online]);

  const byDay = useMemo(() => {
    const m = new Map<string, Proposal[]>();
    for (const p of items) {
      const k = dayOf(p);
      m.set(k, [...(m.get(k) ?? []), p]);
    }
    return m;
  }, [items]);

  const replace = (np: Proposal) => setItems((l) => l.map((x) => (x.id === np.id ? np : x)));
  const dayList = byDay.get(selected) ?? [];
  const shift = (n: number) => setMonth(new Date(month.getFullYear(), month.getMonth() + n, 1));
  const goToday = () => {
    const n = new Date();
    setMonth(new Date(n.getFullYear(), n.getMonth(), 1));
    setSelected(ymd(n));
  };

  return (
    <div className="agenda">
      <div className="agenda-main">
        {status?.setup && !status.setup.ready && (
          <section className="card">
            <h3>Falta pouco para começar</h3>
            <SetupChecklist />
          </section>
        )}
        {status?.setup?.ready && items.length === 0 && recent.length === 0 && (
          <section className="card empty">
            <p>Tudo pronto. Quando aparecer um plantão do seu jeito, ele surge aqui.</p>
            {!settings?.active && <p className="soft">O app está pausado: ligue em Ativo lá em cima.</p>}
          </section>
        )}
        <Calendar
          month={month}
          selected={selected}
          byDay={byDay}
          onSelect={(d) => setSelected(d)}
          onPrev={() => shift(-1)}
          onNext={() => shift(1)}
          onToday={goToday}
        />
        <section className="card">
          <h3>Ao vivo</h3>
          {recent.length === 0 ? (
            <p className="soft">Aguardando novas propostas dos grupos monitorados…</p>
          ) : (
            <div className="list">
              {recent.slice(0, 5).map((p) => (
                <ProposalCard key={p.id} proposal={p} />
              ))}
            </div>
          )}
        </section>
      </div>
      <aside className="card day-panel" aria-label="Propostas do dia">
        <h3 className="cap">{fmtDateLong(selected)}</h3>
        {dayList.length === 0 ? (
          <p className="soft">Nenhuma proposta neste dia.</p>
        ) : (
          <div className="list">
            {dayList.map((p) => (
              <ProposalCard key={p.id} proposal={p} onChanged={replace} />
            ))}
          </div>
        )}
      </aside>
    </div>
  );
}
