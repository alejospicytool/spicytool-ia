// Reglas de los archivos y links adjuntos (tickets, tareas, devs y propuestas del CRM). Tienen que coincidir con el bucket "attachments" de Supabase
// (20 MB y estos tipos): si el bucket cambia, cambiar también acá. Lógica pura, con tests.
export const ATTACHMENT_MAX_BYTES = 20 * 1024 * 1024;
export const ATTACHMENT_MIME_TYPES = [
  "image/jpeg", "image/png", "image/gif", "image/webp", "application/pdf", "video/mp4", "video/webm", "video/quicktime", "text/plain", "text/csv",
  "application/msword", "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.ms-excel", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.ms-powerpoint", "application/vnd.openxmlformats-officedocument.presentationml.presentation",
];
export const FILE_TYPES_HELP = "imágenes, PDF, video, Word, Excel, PowerPoint, CSV y TXT";
export const LINK_MAX_LENGTH = 2000;

// "" si el archivo se puede subir; si no, el motivo.
export function validateFile(file) {
  if (!file) return "No se eligió ningún archivo.";
  if (file.size > ATTACHMENT_MAX_BYTES) return "El archivo supera el límite de 20MB.";
  if (!ATTACHMENT_MIME_TYPES.includes(file.type)) return "Tipo de archivo no permitido. Se aceptan " + FILE_TYPES_HELP + ".";
  return "";
}

// Nombre apto para la ruta del storage (sin tildes ni caracteres raros); el original queda aparte para mostrarlo.
export const safeFileName = (name) => String(name || "archivo").normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^A-Za-z0-9._-]+/g, "_");

// Ruta de un archivo de una propuesta de un negocio del CRM. La base compara las dos primeras carpetas ("crm_deal" y el id del negocio) para decidir quién lo puede ver.
export const dealFilePath = (dealId, fileName, now = Date.now(), rand = Math.random().toString(36).slice(2, 6)) => `crm_deal/${dealId}/${now}-${rand}-${safeFileName(fileName)}`;

// Link de una propuesta (Canva, Google Drive, etc.). Solo http/https: nunca javascript: ni otros esquemas. Devuelve { ok, url, title } o { ok: false, error }.
export function validateLink(rawUrl, rawTitle = "") {
  let s = String(rawUrl || "").trim();
  if (!s) return { ok: false, error: "Pegá el link." };
  if (!/^[a-z][a-z0-9+.-]*:/i.test(s)) s = "https://" + s;
  if (s.length > LINK_MAX_LENGTH) return { ok: false, error: "El link es demasiado largo." };
  let u;
  try { u = new URL(s); } catch { return { ok: false, error: "Ese link no es válido." }; }
  if (u.protocol !== "https:" && u.protocol !== "http:") return { ok: false, error: "El link tiene que empezar con http:// o https://." };
  if (!u.hostname.includes(".")) return { ok: false, error: "Ese link no es válido." };
  const title = String(rawTitle || "").trim().slice(0, 120) || u.hostname.replace(/^www\./, "");
  return { ok: true, url: u.toString(), title };
}

export const formatSize = (bytes) => {
  const n = Number(bytes) || 0;
  return n >= 1048576 ? (n / 1048576).toFixed(1).replace(".", ",") + " MB" : n >= 1024 ? Math.round(n / 1024) + " KB" : n + " B";
};
