// Pestaña "Accesos y notas" de la ficha del usuario (Admin Spicy): con qué mail o usuario se entra a cada portal del cliente
// (Kiteprop, Zonaprop, Argenprop, Mercado Libre…) y notas libres. Es de la COMPANY: lo ven todos sus usuarios. NO guarda contraseñas.
// Se lee y escribe directo en Supabase (tabla client_accesses, ver supabase_cliente_accesos.sql); los permisos los hace cumplir la base.
import { useState } from "react";
import { Modal, fmtDate } from "../revenue/revenueUi.jsx";
import { askConfirm } from "../confirmStore.js";
import { DataTable } from "./adminUi.jsx";
import { useAsync } from "./adminHooks.js";
import { PORTALS, ACCESS_LIMITS, buildAccessPayload, buildNotePayload, accessSecretText, hasSecretLook, formFromAccess, emptyAccessForm, splitRows } from "./accesosLogic.js";

const rid = (p) => `${p}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
const Field = ({ label, error, hint, children }) => <div className="field"><label className="field-label">{label}</label>{children}{hint && <div style={{ fontSize: 11, color: "var(--muted)", marginTop: 3 }}>{hint}</div>}{error && <div className="err" role="alert">{error}</div>}</div>;
const Card = ({ title, sub, action, children }) => <div className="card"><div className="card-title"><span>{title}{sub != null && <span className="card-sub">{sub}</span>}</span>{action}</div>{children}</div>;
const READ_TITLE = "Tu usuario puede ver Admin Spicy pero no hacer cambios. Pedile a un admin que te habilite las acciones.";
const who = (r) => <>{r.created_by_email || "—"}<div style={{ fontSize: 11, color: "var(--muted)" }}>{fmtDate(r.created_at)}{r.updated_at && r.updated_at !== r.created_at && Math.abs(new Date(r.updated_at) - new Date(r.created_at)) > 60000 ? " · editado " + fmtDate(r.updated_at) : ""}</div></>;

function CopyLogin({ text }) {
  const [st, setSt] = useState("");
  async function copy() { try { await navigator.clipboard.writeText(text); setSt("ok"); } catch { setSt("fail"); } setTimeout(() => setSt(""), 2000); }
  return <button className="btn-sm" type="button" onClick={copy} title="Copiar al portapapeles">{st === "ok" ? "¡Copiado!" : st === "fail" ? "Copialo a mano" : "Copiar"}</button>;
}

function AccessDialog({ initial, busy, error, onSave, onClose }) {
  const [f, setF] = useState(initial), [errors, setErrors] = useState({}), [warned, setWarned] = useState(false);
  const set = (k) => (e) => { setF({ ...f, [k]: e.target.value }); setWarned(false); };
  function submit() {
    const v = buildAccessPayload(f);
    if (!v.ok) { setErrors(v.errors); return; }
    setErrors({});
    if (hasSecretLook(accessSecretText(f)) && !warned) { setWarned(true); return; }
    onSave(v.value);
  }
  return (
    <Modal title={initial.id ? "Editar acceso" : "Nuevo acceso"} onClose={onClose} footer={<><button className="btn-secondary" disabled={busy} onClick={onClose}>Cancelar</button><button className="btn-primary" disabled={busy} onClick={submit}>{busy ? "Guardando…" : warned ? "Guardar igual" : "Guardar"}</button></>}>
      <Field label="Portal" error={errors.portal}>
        <select className="inp" value={f.portal} onChange={set("portal")}>{PORTALS.map((p) => <option key={p} value={p}>{p}</option>)}</select>
      </Field>
      {f.portal === "Otro" && <Field label="Nombre del portal"><input className="inp" maxLength={ACCESS_LIMITS.portal} value={f.otherPortal} onChange={set("otherPortal")} placeholder="Por ejemplo, Inmuebles24" /></Field>}
      <Field label="Mail o usuario con el que se entra" error={errors.login}><input className="inp" maxLength={ACCESS_LIMITS.login} value={f.login} onChange={set("login")} placeholder="ventas@inmobiliaria.com" autoComplete="off" /></Field>
      <Field label="Link de ingreso (opcional)" error={errors.url}><input className="inp" maxLength={ACCESS_LIMITS.url} value={f.url} onChange={set("url")} placeholder="https://…" autoComplete="off" /></Field>
      <Field label="Comentario (opcional)" error={errors.notes} hint="Por ejemplo quién lo maneja, si la cuenta es de la inmobiliaria o del dueño, cómo se recupera el acceso.">
        <textarea className="inp" rows={3} maxLength={ACCESS_LIMITS.notes} value={f.notes} onChange={set("notes")} />
      </Field>
      <div style={{ fontSize: 11, color: "var(--muted)" }}>Acá no se guardan contraseñas: usá el gestor de contraseñas del equipo.</div>
      {warned && <div className="notice" role="alert" style={{ background: "#FEF3C7", color: "#92400E", border: "1px solid #FCE4A0", marginTop: 10 }}>Lo que escribiste parece una contraseña o una clave. Si es así, borrala y guardala en el gestor de contraseñas. Si no lo es, tocá “Guardar igual”.</div>}
      {error && <div className="err" role="alert" style={{ marginTop: 10 }}>{error}</div>}
    </Modal>
  );
}

export default function AccesosTab({ sb, companyId, actor, canEdit }) {
  const [version, setVersion] = useState(0), [dialog, setDialog] = useState(null), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const [noteText, setNoteText] = useState(""), [noteError, setNoteError] = useState(""), [noteWarned, setNoteWarned] = useState(false), [rowError, setRowError] = useState("");
  const res = useAsync(async () => {
    const { data, error: e } = await sb.from("client_accesses").select("*").eq("company_id", companyId).order("created_at", { ascending: true });
    if (e) throw new Error("No se pudieron cargar los accesos: " + e.message);
    return data || [];
  }, `accesos:${companyId}:${version}`);
  const reload = () => setVersion((v) => v + 1);
  const me = async () => { const { data } = await sb.auth.getSession(); return data && data.session ? data.session.user : null; };

  async function saveAccess(value) {
    setBusy(true); setError("");
    try {
      let r;
      if (dialog.id) {
        r = await sb.from("client_accesses").update({ ...value, updated_at: new Date().toISOString() }).eq("id", dialog.id).select("id");
        if (!r.error && !(r.data || []).length) r = { error: { message: "tu usuario no tiene permiso para editar este acceso" } };
      } else {
        const u = await me();
        if (!u) throw new Error("La sesión venció. Volvé a entrar al backoffice.");
        r = await sb.from("client_accesses").insert({ id: rid("acc"), company_id: companyId, ...value, created_by: u.id, created_by_email: u.email || actor });
      }
      if (r.error) throw new Error(r.error.message);
      setDialog(null); reload();
    } catch (e) { setError("No se pudo guardar: " + (e.message || e)); }
    setBusy(false);
  }

  async function remove(row, label) {
    if (!(await askConfirm({ title: "Eliminar " + label, message: label === "nota" ? "Se va a eliminar esta nota. No se puede deshacer." : `Se va a eliminar el acceso a ${row.portal}${row.login ? " (" + row.login + ")" : ""}. No se puede deshacer.` }))) return;
    setRowError("");
    const { data, error: e } = await sb.from("client_accesses").delete().eq("id", row.id).select("id");
    if (e) setRowError("No se pudo eliminar: " + e.message);
    else if (!(data || []).length) setRowError("No se pudo eliminar: tu usuario no tiene permiso para borrar esto.");
    else reload();
  }

  async function addNote() {
    const v = buildNotePayload(noteText);
    if (!v.ok) { setNoteError(v.error); return; }
    if (hasSecretLook(noteText) && !noteWarned) { setNoteWarned(true); return; }
    setBusy(true); setNoteError("");
    try {
      const u = await me();
      if (!u) throw new Error("La sesión venció. Volvé a entrar al backoffice.");
      const { error: e } = await sb.from("client_accesses").insert({ id: rid("nota"), company_id: companyId, ...v.value, created_by: u.id, created_by_email: u.email || actor });
      if (e) throw new Error(e.message);
      setNoteText(""); setNoteWarned(false); reload();
    } catch (e) { setNoteError("No se pudo guardar: " + (e.message || e)); }
    setBusy(false);
  }

  if (res.loading) return <div className="empty">Cargando…</div>;
  if (res.error) return <div className="err" role="alert">{res.error}</div>;
  const { accesses, notes } = splitRows(res.data);
  const ro = canEdit ? {} : { disabled: true, title: READ_TITLE };
  const ownNote = (n) => canEdit && (n.created_by_email || "").toLowerCase() === String(actor || "").toLowerCase();

  return (
    <>
      <Card title="Accesos a portales" sub={accesses.length} action={<button className="btn-primary" {...ro} onClick={() => { setError(""); setDialog(emptyAccessForm()); }}>+ Agregar acceso</button>}>
        <div style={{ fontSize: 12, color: "var(--muted)", marginBottom: 10 }}>Con qué mail o usuario se entra a cada portal de este cliente. Son de la company: los ven todos sus usuarios. No se guardan contraseñas.</div>
        {rowError && <div className="err" role="alert" style={{ marginBottom: 10 }}>{rowError}</div>}
        <DataTable rowKey="id" rows={accesses} empty="Todavía no hay accesos cargados para esta company." columns={[
          { key: "portal", label: "Portal", render: (r) => <b>{r.portal}</b> },
          { key: "login", label: "Mail o usuario", render: (r) => (r.login ? <span style={{ overflowWrap: "anywhere" }}>{r.login} <CopyLogin text={r.login} /></span> : <span style={{ color: "var(--muted)" }}>—</span>) },
          { key: "url", label: "Link", render: (r) => (r.url ? <a href={r.url} target="_blank" rel="noopener noreferrer">Abrir</a> : "—") },
          { key: "notes", label: "Comentario", muted: true, render: (r) => (r.notes ? <span style={{ whiteSpace: "pre-wrap" }}>{r.notes}</span> : "—") },
          { key: "who", label: "Cargado por", muted: true, render: who },
          { key: "act", label: "", render: (r) => (canEdit ? <span style={{ display: "inline-flex", gap: 6 }}><button className="btn-sm" onClick={() => { setError(""); setDialog({ ...formFromAccess(r), id: r.id }); }}>Editar</button><button className="btn-sm" onClick={() => remove(r, "acceso")}>Borrar</button></span> : null) },
        ]} />
      </Card>
      <Card title="Notas del cliente" sub={notes.length}>
        {canEdit && (
          <div style={{ marginBottom: 14 }}>
            <textarea className="inp" rows={3} maxLength={ACCESS_LIMITS.note} aria-label="Nueva nota" placeholder="Escribí una nota sobre este cliente…" value={noteText} onChange={(e) => { setNoteText(e.target.value); setNoteWarned(false); }} />
            {noteWarned && <div className="notice" role="alert" style={{ background: "#FEF3C7", color: "#92400E", border: "1px solid #FCE4A0", marginTop: 8 }}>Lo que escribiste parece una contraseña o una clave. Si es así, borrala y guardala en el gestor de contraseñas. Si no lo es, tocá “Guardar igual”.</div>}
            {noteError && <div className="err" role="alert" style={{ marginTop: 8 }}>{noteError}</div>}
            <div style={{ marginTop: 8 }}><button className="btn-primary" disabled={busy || !noteText.trim()} onClick={addNote}>{noteWarned ? "Guardar igual" : "Agregar nota"}</button></div>
          </div>
        )}
        {notes.length === 0 ? <div className="empty">Todavía no hay notas para esta company.</div> : notes.map((n) => (
          <div key={n.id} style={{ borderTop: "1px solid var(--border)", padding: "10px 0" }}>
            <div style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere", fontSize: 13 }}>{n.notes}</div>
            <div style={{ display: "flex", gap: 10, alignItems: "center", marginTop: 4, fontSize: 11, color: "var(--muted)" }}>
              <span>{n.created_by_email} · {fmtDate(n.created_at)}</span>
              {ownNote(n) && <button className="btn-sm" onClick={() => remove(n, "nota")}>Borrar</button>}
            </div>
          </div>
        ))}
      </Card>
      {dialog && <AccessDialog initial={dialog} busy={busy} error={error} onSave={saveAccess} onClose={() => setDialog(null)} />}
    </>
  );
}
