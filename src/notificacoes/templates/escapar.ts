const ENTIDADES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

/** Escapa texto para entrar com segurança em HTML (conteúdo ou atributo entre aspas). */
export const escaparHtml = (texto: string): string => texto.replace(/[&<>"']/g, (caractere) => ENTIDADES[caractere]);
