import { monthTitle, STATUS_TONE, WEEKDAYS_SHORT, ymd } from "../format";
import type { Proposal } from "../types";

export function gridStart(month: Date): Date {
  const first = new Date(month.getFullYear(), month.getMonth(), 1);
  return new Date(first.getFullYear(), first.getMonth(), 1 - first.getDay());
}

export default function Calendar({
  month,
  selected,
  byDay,
  onSelect,
  onPrev,
  onNext,
  onToday,
}: {
  month: Date;
  selected: string;
  byDay: Map<string, Proposal[]>;
  onSelect: (d: string) => void;
  onPrev: () => void;
  onNext: () => void;
  onToday: () => void;
}) {
  const start = gridStart(month);
  const today = ymd(new Date());
  const cells = Array.from({ length: 42 }, (_, i) => new Date(start.getFullYear(), start.getMonth(), start.getDate() + i));

  return (
    <section className="card calendar" aria-label="Calendário">
      <div className="cal-head">
        <h2>{monthTitle(month)}</h2>
        <div className="cal-nav">
          <button type="button" className="btn btn-sm" onClick={onToday}>
            Hoje
          </button>
          <button type="button" className="icon-btn" aria-label="Mês anterior" onClick={onPrev}>
            ‹
          </button>
          <button type="button" className="icon-btn" aria-label="Próximo mês" onClick={onNext}>
            ›
          </button>
        </div>
      </div>
      <div className="cal-grid cal-weekdays" aria-hidden="true">
        {WEEKDAYS_SHORT.map((w) => (
          <div key={w}>{w}</div>
        ))}
      </div>
      <div className="cal-grid">
        {cells.map((d) => {
          const key = ymd(d);
          const list = byDay.get(key) ?? [];
          const outside = d.getMonth() !== month.getMonth();
          const cls = ["cal-day", outside && "outside", key === today && "today", key === selected && "selected"]
            .filter(Boolean)
            .join(" ");
          return (
            <button
              type="button"
              key={key}
              className={cls}
              aria-pressed={key === selected}
              aria-label={`${d.toLocaleDateString("pt-BR", { day: "numeric", month: "long" })}, ${list.length} proposta${list.length === 1 ? "" : "s"}`}
              onClick={() => onSelect(key)}
            >
              <span className="cal-num">{d.getDate()}</span>
              <span className="cal-dots">
                {list.slice(0, 3).map((p) => (
                  <i key={p.id} className={`dot dot-${STATUS_TONE[p.status]}`} />
                ))}
                {list.length > 0 && <span className="cal-count">{list.length}</span>}
              </span>
            </button>
          );
        })}
      </div>
      <div className="legend">
        <span><i className="dot dot-mint" /> Respondida</span>
        <span><i className="dot dot-peach" /> Pendente</span>
        <span><i className="dot dot-rose" /> Falhou</span>
        <span><i className="dot dot-sand" /> Incompatível</span>
      </div>
    </section>
  );
}
