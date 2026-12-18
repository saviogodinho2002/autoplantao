// Normalização de texto: minúsculas, sem acento, espaços colapsados.
export function norm(s) {
    return String(s ?? "")
        .normalize("NFD")
        .replace(/[̀-ͯ]/g, "")
        .toLowerCase()
        .replace(/\s+/g, " ")
        .trim();
}
