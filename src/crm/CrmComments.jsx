// Comentarios de un negocio del CRM, con @menciones. Quien es mencionado recibe aviso (push e Inicio) y puede ver el negocio en solo lectura.
// me: { user_id, email, first_name } · canDelete: el autor siempre puede borrar lo suyo; un admin cualquiera (lo decide la base, acá solo se muestra el botón).
import { useState } from "react";
import { useAsync } from "../admin/adminHooks.js";
import { askConfirm } from "../confirmStore.js";
import MentionBox from "./MentionBox.jsx";
import { listComments, listMentionable, addComment, updateComment, deleteComment, mentionLabels, mentionsIn, renderParts, whenShort } from "./crmComments.js";

export default function DealComments({ sb, dealId, me, isAdmin = false, readOnlyNote = false }) {
  const [rev, setRev] = useState(0);
  const comments = useAsync(() => listComments(sb, dealId), dealId + ":" + rev);
  const people = useAsync(() => listMentionable(sb), "people");
  const [text, setText] = useState(""), [picked, setPicked] = useState([]), [busy, setBusy] = useState(false), [err, setErr] = useState("");
  const [editId, setEditId] = useState(null), [editText, setEditText] = useState(""), [editPicked, setEditPicked] = useState([]);

  const users = people.data || [];
  const labels = mentionLabels(users);
  const mine = (c) => (me && me.user_id ? c.author_id === me.user_id : !!me && c.author_email === me.email);
  const rows = comments.data || [];

  async function send() {
    setBusy(true); setErr("");
    const m = await addComment(sb, dealId, text, mentionsIn(text, picked, labels), me);
    if (m) setErr(m); else { setText(""); setPicked([]); setRev((r) => r + 1); }
    setBusy(false);
  }
  async function saveEdit() {
    setBusy(true); setErr("");
    const m = await updateComment(sb, editId, editText, mentionsIn(editText, editPicked, labels));
    if (m) setErr(m); else { setEditId(null); setRev((r) => r + 1); }
    setBusy(false);
  }
  async function remove(c) {
    if (!(await askConfirm({ title: "Eliminar comentario", message: "Se elimina este comentario. No se puede deshacer.", confirmLabel: "Eliminar" }))) return;
    setBusy(true); setErr("");
    const m = await deleteComment(sb, c.id);
    if (m) setErr(m); else setRev((r) => r + 1);
    setBusy(false);
  }
  function startEdit(c) {
    // Las menciones ya guardadas se conservan mientras su @nombre siga en el texto
    setEditId(c.id); setEditText(c.body); setEditPicked(c.mentions || []);
  }

  return (
    <div className="crm-f full" style={{ gap: 6 }}>
      <span>Comentarios{rows.length ? ` (${rows.length})` : ""}</span>
      {readOnlyNote && <span style={{ fontSize: 12, color: "#8A5A00", background: "#FFF6E0", borderRadius: 8, padding: "6px 10px", fontWeight: 400 }}>Te mencionaron en este negocio: lo ves en solo lectura y podés comentar.</span>}
      {comments.loading && <span style={{ fontSize: 12, color: "#999" }}>Cargando…</span>}
      {comments.error && <p className="crm-err" role="alert" style={{ margin: 0 }}>No se pudieron cargar los comentarios: {comments.error}</p>}
      {!comments.loading && !comments.error && rows.length === 0 && <span style={{ fontSize: 12, color: "#999", fontWeight: 400 }}>Todavía no hay comentarios. Escribí @ para avisarle a alguien del equipo.</span>}
      {rows.map((c) => (
        <div key={c.id} style={{ padding: "8px 10px", background: "#FAFAFB", border: "1px solid #EEE", borderRadius: 10, fontWeight: 400 }}>
          <div style={{ display: "flex", gap: 8, alignItems: "baseline", fontSize: 12, color: "#888" }}>
            <b style={{ color: "#222", fontWeight: 600 }}>{c.author_name || String(c.author_email || "").split("@")[0] || "—"}</b>
            <time dateTime={c.created_at} title={new Date(c.created_at).toLocaleString("es-AR", { timeZone: "America/Argentina/Buenos_Aires" })}>{whenShort(c.created_at)}</time>
            {c.updated_at && c.updated_at !== c.created_at && <em>(editado)</em>}
            <span style={{ flex: 1 }} />
            {mine(c) && editId !== c.id && <button type="button" className="crm-btn sm" disabled={busy} onClick={() => startEdit(c)}>Editar</button>}
            {(mine(c) || isAdmin) && editId !== c.id && <button type="button" className="crm-btn sm" disabled={busy} onClick={() => remove(c)}>Eliminar</button>}
          </div>
          {editId === c.id ? (
            <div style={{ marginTop: 6, display: "grid", gap: 6 }}>
              <MentionBox value={editText} onChange={setEditText} onPick={(id) => setEditPicked((p) => (p.includes(id) ? p : [...p, id]))} users={users} labels={labels} rows={3} autoFocus ariaLabel="Editar comentario" />
              <div style={{ display: "flex", gap: 6, justifyContent: "flex-end" }}>
                <button type="button" className="crm-btn sm" onClick={() => setEditId(null)}>Cancelar</button>
                <button type="button" className="crm-btn sm primary" disabled={busy || !editText.trim()} onClick={saveEdit}>Guardar</button>
              </div>
            </div>
          ) : (
            <p style={{ margin: "4px 0 0", fontSize: 13.5, color: "#222", whiteSpace: "pre-wrap", wordBreak: "break-word" }}>
              {renderParts(c.body, c.mentions, labels).map((p, i) => (p.m ? <b key={i} style={{ color: "#C2410C", background: "#FFF1E8", borderRadius: 4, padding: "0 3px", fontWeight: 600 }}>{p.t}</b> : <span key={i}>{p.t}</span>))}
            </p>
          )}
        </div>))}
      <MentionBox value={text} onChange={setText} onPick={(id) => setPicked((p) => (p.includes(id) ? p : [...p, id]))} users={users} labels={labels} rows={2} placeholder="Escribí un comentario. Con @ nombrás a alguien y le llega el aviso." ariaLabel="Nuevo comentario" />
      {err && <p className="crm-err" role="alert" style={{ margin: 0 }}>{err}</p>}
      <div style={{ display: "flex", justifyContent: "flex-end" }}>
        <button type="button" className="crm-btn primary" disabled={busy || !text.trim()} onClick={send}>{busy ? "Enviando…" : "Comentar"}</button>
      </div>
    </div>
  );
}
