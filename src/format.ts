import type { Extraction, Objective, ProposalStatus, Speed } from "./types";

const brl = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL", maximumFractionDigits: 2 });

export const money = (v: number) => brl.format(v).replace(/ /g, " ");

export function valueLabel(v: number | null, tipo: "total" | "hora" | null): string | null {
  if (v == null) return null;
  return money(v) + (tipo === "hora" ? "/h" : "");
}

export function ymd(d: Date): string {
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${m}-${day}`;
}

export function parseYmd(s: string): Date {
  const [y, m, d] = s.split("-").map(Number);
  return new Date(y, m - 1, d);
}

export function fmtDate(s: string | null): string {
  if (!s) return "";
  return parseYmd(s).toLocaleDateString("pt-BR", { weekday: "short", day: "2-digit", month: "2-digit" });
}

export function fmtDateLong(s: string): string {
  return parseYmd(s).toLocaleDateString("pt-BR", { weekday: "long", day: "numeric", month: "long" });
}

export function fmtReceived(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
}

export function monthTitle(d: Date): string {
  const t = d.toLocaleDateString("pt-BR", { month: "long", year: "numeric" });
  return t.charAt(0).toUpperCase() + t.slice(1);
}

export const WEEKDAYS_SHORT = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];
export const WEEKDAYS_LETTER = ["D", "S", "T", "Q", "Q", "S", "S"];
export const WEEKDAYS_FULL = ["Domingo", "Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado"];

export const STATUS_LABEL: Record<ProposalStatus, string> = {
  respondida: "Respondida",
  pendente: "Pendente",
  falhou: "Falhou",
  incompativel: "Incompatível",
};

export const STATUS_TONE: Record<ProposalStatus, Tone> = {
  respondida: "mint",
  pendente: "peach",
  falhou: "rose",
  incompativel: "sand",
};

export type Tone = "mint" | "lavender" | "peach" | "rose" | "sky" | "sand";

function joinList(items: string[]): string {
  if (items.length <= 1) return items.join("");
  return items.slice(0, -1).join(", ") + " e " + items[items.length - 1];
}

export function objectiveSummary(o: Objective): string {
  const parts: string[] = [];
  parts.push(o.weekdays.length ? joinList([...o.weekdays].sort().map((d) => WEEKDAYS_SHORT[d])) : "Qualquer dia");
  if (o.startTime || o.endTime) parts.push(`${o.startTime ?? "…"}–${o.endTime ?? "…"}`);
  if (o.minValue != null) parts.push(`≥ ${money(o.minValue)}${o.valueType === "hora" ? "/h" : ""}`);
  if (o.sectors.length) parts.push(o.sectors.join(", "));
  if (o.places.length) parts.push(o.places.join(", "));
  return parts.join(" · ");
}

export function extractionChips(x: Extraction): string[] {
  const out: string[] = [];
  if (x.data) out.push(fmtDate(x.data));
  if (x.inicio || x.fim) out.push(`${x.inicio ?? "?"}–${x.fim ?? "?"}`);
  const v = valueLabel(x.valor, x.valor_tipo);
  if (v) out.push(v);
  const loc = [x.local, x.cidade].filter(Boolean).join(", ");
  if (loc) out.push(loc);
  if (x.setor) out.push(x.setor);
  else if (x.especialidade) out.push(x.especialidade);
  return out;
}

export function sizeLabel(mb: number): string {
  return mb >= 1024 ? `${(mb / 1024).toFixed(1).replace(".", ",")} GB` : `${Math.round(mb)} MB`;
}

export const BACKEND_LABEL: Record<string, string> = {
  metal: "GPU (Metal)",
  vulkan: "GPU (Vulkan)",
  cuda: "GPU (CUDA)",
  cpu: "CPU",
};

export function avgLabel(ms: number): string {
  return `~${(ms / 1000).toFixed(1).replace(".", ",")} s por mensagem`;
}

export function secLabel(ms: number): string {
  return `≈ ${(ms / 1000).toFixed(1).replace(".", ",")} s`;
}

export function memLabel(mb: number): string {
  return mb >= 1024 ? `${(mb / 1024).toFixed(1).replace(".", ",")} GB` : `${Math.round(mb)} MB`;
}

export const SPEED_LABEL: Record<Speed, string> = {
  relampago: "Relâmpago",
  rapido: "Rápido",
  cuidadoso: "Cuidadoso",
};

export const AI_DOUBT_PREFIX = "conferência da IA: ";

export const aiDoubt = (reasons: string[]): string | null => {
  const r = reasons.find((x) => x.startsWith(AI_DOUBT_PREFIX));
  return r ? r.slice(AI_DOUBT_PREFIX.length) : null;
};

const FIELD_NAMES: Record<string, string> = {
  data: "dia",
  "dia da semana": "dia",
  inicio: "horário",
  início: "horário",
  "horário": "horário",
  valor: "valor",
  local: "local",
  setor: "setor",
};

const cap1 = (s: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

/** Traduz os motivos técnicos do servidor para frases simples. */
export function humanReason(r: string): string {
  const s = r.trim();
  let m: RegExpExecArray | null;
  if ((m = /^item (\d+):\s*(.*)$/i.exec(s))) return `Plantão ${m[1]} da mensagem: ${humanReason(m[2])}`;
  if (/^conferência da IA:\s*/i.test(s)) return "A IA conferiu depois: " + s.replace(/^conferência da IA:\s*/i, "");
  if (/^simulação: nada foi enviado/i.test(s)) return "Teste: nada foi enviado";
  if ((m = /^falha ao enviar:\s*(.*)$/i.exec(s))) return `Não deu para enviar (${m[1]})`;
  if (/^nenhum objetivo ativo/i.test(s)) return "Você não tem nenhum objetivo ligado";
  if (/^objetivo sem restri/i.test(s)) return "Seu objetivo aceita qualquer plantão";
  if (/^objetivo desativado/i.test(s)) return "Objetivo desligado";
  if (/^grupo fora dos grupos do objetivo/i.test(s)) return "Esse grupo não está no objetivo";
  if (/^grupo permitido pelo objetivo/i.test(s)) return "Esse grupo está no objetivo";
  if (/^não é uma proposta/i.test(s)) return "Não parece oferta de plantão";
  if (/^já respondida em outro grupo/i.test(s)) return "Você já respondeu a esse plantão em outro grupo";
  if ((m = /^conflita com plantão de (.*)$/i.exec(s))) return `Choca com outro plantão seu (${m[1]})`;
  if ((m = /^limite de (\d+) respostas por hora atingido/i.exec(s))) return `Limite de ${m[1]} respostas por hora atingido`;
  if ((m = /^data (\d+\/\d+) já passou/i.exec(s))) return `O dia ${m[1]} já passou`;
  if ((m = /^(.+?) não informado$/i.exec(s))) {
    const key = m[1].toLowerCase();
    const f = FIELD_NAMES[key] ?? (key.startsWith("duração") ? "tempo de duração" : key);
    return `A mensagem não diz o ${f}`;
  }
  if ((m = /^(?:início|horário) (.+?) (dentro da|fora da) janela (.+)$/i.exec(s)))
    return `Horário ${m[1]} ${m[2] === "dentro da" ? "está dentro da" : "está fora da"} janela ${m[3]}`;
  return cap1(s);
}

export const pctLabel = (p: number | null | undefined): string => `${Math.round((p ?? 0) * 100)}%`;
