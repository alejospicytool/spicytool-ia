// Sección "Propuestas y archivos" de la ficha de un negocio del CRM: subir un archivo (PDF, Word, PowerPoint…, hasta 20 MB) o pegar un link, ver quién y cuándo, abrir y borrar.
import { useEffect, useRef, useState } from "react";
import { listDealFiles, uploadDealFile, addDealLink, fileUrl, deleteDealFile } from "./crmFiles.js";
import { formatSize, FILE_TYPES_HELP } from "../attachmentsRules.js";
import { askConfirm } from "../confirmStore.js";

const who = (email) => String(email || "").split("@")[0] || "—";
const day = (iso) => (iso ? new Date(iso).toLocaleDateString("es-AR", { day: "numeric", month: "short", timeZone: "America/Argentina/Buenos_Aires" }) : "");

// me: { email } · canDelete: false para el vendedor (la base también lo bloquea).
export default function DealFiles({ sb, dealId, me, canDelete = true }) {
  const [rows, setRows] = useState(null), [err, setErr] = useState(""), [busy, setBusy] = useState(false), [showLink, setShowLink] = useState(false), [lk, setLk] = useState({ url: "", title: "" });
  const fileRef = useRef(null);

  useEffect(() => {
    let alive = true;
    listDealFiles(sb, dealId).then((r) => { if (alive) setRows(r); }, (e) => { if (alive) { setRows([]); setErr("No se pudieron cargar las propuestas: " + (e.message || e)); } });
    return () => { alive = false; };
  }, [sb, dealId]);
  const reload = () => listDealFiles(sb, dealId).then(setRows, (e) => setErr("No se pudieron cargar las propuestas: " + (e.message || e)));

  async function pick(e) {
    const files = [...(e.target.files || [])]; e.target.value = "";
    if (!files.length) return;
    setBusy(true); setErr("");
    for (const f of files) { const m = await uploadDealFile(sb, dealId, f, me && me.email); if (m) { setErr(f.name + ": " + m); break; } }
    await reload(); setBusy(false);
  }
  async function saveLink() {
    setBusy(true); setErr("");
    const m = await addDealLink(sb, dealId, lk.url, lk.title, me && me.email);
    if (m) setErr(m); else { setLk({ url: "", title: "" }); setShowLink(false); await reload(); }
    setBusy(false);
  }
  async function open(a) {
    setErr("");
    const r = await fileUrl(sb, a);
    if (r.error) setErr(r.error); else window.open(r.url, "_blank", "noopener,noreferrer");
  }
  async function remove(a) {
    if (!(await askConfirm({ title: "Eliminar", message: `Se elimina "${a.file_name}" del negocio. No se puede deshacer.`, confirmLabel: "Eliminar" }))) return;
    setBusy(true); setErr("");
    const m = await deleteDealFile(sb, a);
    if (m) setErr(m); else await reload();
    setBusy(false);
  }

  return (
    <div className="crm-f full" style={{ gap: 6 }}>
      <span>Propuestas y archivos{rows && rows.length ? ` (${rows.length})` : ""}</span>
      {rows === null && <span style={{ fontSize: 12, color: "#999" }}>Cargando…</span>}
      {rows && rows.length === 0 && !err && <span style={{ fontSize: 12, color: "#999", fontWeight: 400 }}>Todavía no hay propuestas. Subí el PDF que le mandaste al cliente o pegá el link.</span>}
      {(rows || []).map((a) => (
        <div key={a.id} style={{ display: "flex", alignItems: "center", gap: 8, padding: "6px 0", borderBottom: "1px solid #F1F1F1", fontWeight: 400 }}>
          <span aria-hidden="true">{a.url ? "🔗" : "📄"}</span>
          <button type="button" onClick={() => open(a)} style={{ flex: 1, minWidth: 0, textAlign: "left", background: "none", border: "none", padding: 0, cursor: "pointer", color: "#111", fontSize: 13, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title="Abrir">{a.file_name}</button>
          <span style={{ fontSize: 11, color: "#999", flexShrink: 0 }}>{a.url ? "link" : formatSize(a.size_bytes)} · {who(a.uploaded_by)} · {day(a.created_at)}</span>
          {canDelete && <button type="button" className="crm-btn sm" disabled={busy} onClick={() => remove(a)}>Eliminar</button>}
        </div>))}
      {err && <p className="crm-err" role="alert" style={{ margin: "4px 0 0" }}>{err}</p>}
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 4 }}>
        <input ref={fileRef} type="file" multiple hidden onChange={pick} />
        <button type="button" className="crm-btn" disabled={busy} onClick={() => fileRef.current && fileRef.current.click()}>{busy ? "Subiendo…" : "Subir archivo"}</button>
        <button type="button" className="crm-btn" disabled={busy} onClick={() => setShowLink((v) => !v)}>Pegar link</button>
      </div>
      <span style={{ fontSize: 11, color: "#aaa", fontWeight: 400 }}>Hasta 20 MB por archivo: {FILE_TYPES_HELP}.</span>
      {showLink && (
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
          <input className="spicy-input" placeholder="https://www.canva.com/…" value={lk.url} onChange={(e) => setLk({ ...lk, url: e.target.value })} style={{ flex: "2 1 220px" }} aria-label="Link de la propuesta" />
          <input className="spicy-input" placeholder="Nombre (opcional)" value={lk.title} onChange={(e) => setLk({ ...lk, title: e.target.value })} style={{ flex: "1 1 140px" }} aria-label="Nombre del link" />
          <button type="button" className="crm-btn primary" disabled={busy || !lk.url.trim()} onClick={saveLink}>Agregar</button>
        </div>
      )}
    </div>
  );
}
