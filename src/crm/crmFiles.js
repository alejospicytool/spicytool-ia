// Propuestas y archivos de un negocio del CRM: archivos (al bucket privado "attachments", carpeta crm_deal/<negocio>/) y links (Canva, Drive…).
// La metadata va en la tabla `attachments` con entity_type = 'crm_deal'. Quién ve y quién sube lo decide la base (supabase_crm_propuestas.sql): un vendedor solo
// ve y sube lo de SUS negocios, y no borra. Todas devuelven "" si salió bien o el mensaje de error (sin lanzar), salvo listDealFiles.
import { dealFilePath, validateFile, validateLink } from "../attachmentsRules.js";

const BUCKET = "attachments";
const newId = () => "att_" + Date.now() + "_" + Math.random().toString(36).slice(2, 6);

export async function listDealFiles(sb, dealId) {
  const { data, error } = await sb.from("attachments").select("*").eq("entity_type", "crm_deal").eq("entity_id", dealId).order("created_at");
  if (error) throw error;
  return data || [];
}

export async function uploadDealFile(sb, dealId, file, by) {
  const problem = validateFile(file);
  if (problem) return problem;
  const path = dealFilePath(dealId, file.name);
  const up = await sb.storage.from(BUCKET).upload(path, file, { contentType: file.type });
  if (up.error) return up.error.message;
  const ins = await sb.from("attachments").insert({ id: newId(), entity_type: "crm_deal", entity_id: dealId, file_name: file.name, storage_path: path, content_type: file.type, size_bytes: file.size, uploaded_by: by || null });
  if (ins.error) { await sb.storage.from(BUCKET).remove([path]); return ins.error.message; } // si no se pudo registrar, no queda un archivo suelto (un vendedor no puede borrar: ahí queda y lo limpia un admin)
  return "";
}

export async function addDealLink(sb, dealId, rawUrl, rawTitle, by) {
  const v = validateLink(rawUrl, rawTitle);
  if (!v.ok) return v.error;
  const ins = await sb.from("attachments").insert({ id: newId(), entity_type: "crm_deal", entity_id: dealId, file_name: v.title, storage_path: null, content_type: "link", url: v.url, uploaded_by: by || null });
  return ins.error ? ins.error.message : "";
}

// Dirección para abrir un adjunto: el link tal cual (si es http/https) o una dirección temporal del archivo (60 segundos). { url } o { error }.
export async function fileUrl(sb, att) {
  if (att.url) { const v = validateLink(att.url); return v.ok ? { url: v.url } : { error: "Ese link no es válido." }; }
  const { data, error } = await sb.storage.from(BUCKET).createSignedUrl(att.storage_path, 60);
  return error || !data ? { error: (error && error.message) || "No se pudo abrir el archivo." } : { url: data.signedUrl };
}

export async function deleteDealFile(sb, att) {
  if (att.storage_path) { const r = await sb.storage.from(BUCKET).remove([att.storage_path]); if (r.error) return r.error.message; }
  const d = await sb.from("attachments").delete().eq("id", att.id);
  return d.error ? d.error.message : "";
}

// Al borrar un negocio se borran también sus propuestas (archivos y links). Mejor esfuerzo: si algo falla, el negocio igual se borra.
export async function deleteAllDealFiles(sb, dealId) {
  try {
    const rows = await listDealFiles(sb, dealId);
    const paths = rows.filter((r) => r.storage_path).map((r) => r.storage_path);
    if (paths.length) await sb.storage.from(BUCKET).remove(paths);
    await sb.from("attachments").delete().eq("entity_type", "crm_deal").eq("entity_id", dealId);
  } catch { /* el negocio ya se borró; lo que quede lo limpia un admin */ }
}
