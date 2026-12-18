// Divide uma mensagem com vários plantões (um por linha/dia) em blocos. Puro.
import { norm } from "./normalize.mjs";

const DATE_LINE = /\b\d{1,2}\/\d{1,2}\b|\bdia \d{1,2}\b|\b(domingo|segunda|terca|quarta|quinta|sexta|sabado|hoje|amanha)\b/;
// "pagamento dia 30" não é data de plantão.
const NOT_OFFER_DATE = /pagament|\bpag[ao]s?\b|deposit|receb/;

const hasOwnDate = (line) => {
    const t = norm(line);
    return DATE_LINE.test(t) && !NOT_OFFER_DATE.test(t);
};

/**
 * Se 2+ linhas têm data própria, cada uma vira um bloco (com o cabeçalho antes
 * da primeira e as linhas sem data que a seguem); senão devolve [text].
 * Usa o texto cru: norm() colapsa as quebras de linha.
 */
export function splitOffers(text) {
    const lines = String(text ?? "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const dated = lines.map((l, i) => (hasOwnDate(l) ? i : -1)).filter((i) => i >= 0);
    if (dated.length < 2) return [text];
    const header = lines.slice(0, dated[0]);
    return dated.map((start, k) => [...header, ...lines.slice(start, dated[k + 1] ?? lines.length)].join("\n"));
}
