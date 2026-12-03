// Pantalla "Organigrama" (sección Equipo): la ve cualquier persona con sesión; quien puede editar (admins y las personas que un admin marque) lo
// modifica desde acá: arrastrar cajas, cambiar textos, colores y flechas, y guardar. Lee y guarda en la tabla org_chart (una sola fila).
import { useCallback, useEffect, useRef, useState } from "react";
import OrgChart from "./OrgChart.jsx";
import OrgPanel from "./OrgPanel.jsx";
import OrgEditors from "./OrgEditors.jsx";
import { cleanOrg } from "./orgData.js";
import { addNode, addGroup, updateNode, updateGroup, setNodeText, removeNode, removeGroup, moveItem, resizeItem, nodesInside, addEdge, removeEdge, toggleEdgeDashed, prepareSave } from "./orgLayout.js";

const fecha = (iso) => new Date(iso).toLocaleDateString("es-AR", { day: "numeric", month: "long", year: "numeric", timeZone: "America/Argentina/Buenos_Aires" });

export default function OrganigramaView({ sb, me, isAdmin = false, allUsers = [] }) {
  const [state, setState] = useState({ loading: true, org: null, error: "", at: "" });
  const [editorIds, setEditorIds] = useState([]);
  const [draft, setDraft] = useState(null);       // el organigrama que se está editando (null = no se edita)
  const [past, setPast] = useState([]);           // versiones anteriores del borrador, para Deshacer
  const [selected, setSelected] = useState(null); // { kind: "node" | "group", id }
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState("");
  const svgRef = useRef(null);
  const dragRef = useRef(null);
  const lastKey = useRef(null);

  const load = useCallback(async () => {
    const [o, ed] = await Promise.all([
      sb.from("org_chart").select("data,updated_at").eq("id", 1).maybeSingle(),
      sb.from("org_chart_editors").select("user_id"),
    ]);
    setEditorIds((ed.data || []).map((r) => r.user_id));
    if (o.error) setState({ loading: false, org: null, error: o.error.message, at: "" });
    else if (!o.data) setState({ loading: false, org: null, error: "", at: "" });
    else setState({ loading: false, org: cleanOrg(o.data.data), error: "", at: o.data.updated_at || "" });
  }, [sb]);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- carga inicial de la pantalla
  useEffect(() => { load(); }, [load]);

  const canEdit = isAdmin || (!!me && editorIds.includes(me.id));
  const editing = draft !== null;
  const org = editing ? draft : state.org;
  const dirty = past.length > 0;

  // Cada cambio guarda la versión anterior (para Deshacer). Con `key`, los cambios seguidos del mismo tipo (escribir en un campo) cuentan como uno.
  const commit = (next, key = null) => {
    if (!key || lastKey.current !== key) setPast((p) => [...p.slice(-49), draft]);
    lastKey.current = key;
    setDraft(next);
  };
  const startEdit = () => { setDraft(state.org); setPast([]); setSelected(null); setMsg(""); lastKey.current = null; };
  const cancelEdit = () => {
    if (dirty && !window.confirm("Hay cambios sin guardar. ¿Descartarlos?")) return;
    setDraft(null); setPast([]); setSelected(null); setMsg("");
  };
  const undo = () => { if (!past.length) return; setDraft(past[past.length - 1]); setPast((p) => p.slice(0, -1)); lastKey.current = null; setSelected(null); };

  async function save() {
    setSaving(true); setMsg("");
    const payload = prepareSave(draft);
    const { data, error } = await sb.from("org_chart").update({ data: payload }).eq("id", 1).eq("updated_at", state.at).select("updated_at");
    setSaving(false);
    if (error) { setMsg("No se pudo guardar: " + error.message); return; }
    if (!data || data.length === 0) { setMsg("Alguien más modificó el organigrama mientras lo editabas, o ya no tenés permiso. No se guardó nada: copiá lo que necesites, tocá Cancelar y volvé a abrirlo."); return; }
    setState({ loading: false, org: cleanOrg(payload), error: "", at: data[0].updated_at });
    setDraft(null); setPast([]); setSelected(null); setMsg("Guardado ✓");
  }

  // ── Arrastrar y cambiar tamaño ──
  const svgPoint = (e) => {
    const svg = svgRef.current, m = svg && svg.getScreenCTM();
    if (!svg || !m) return { x: e.clientX, y: e.clientY };
    const pt = svg.createSVGPoint(); pt.x = e.clientX; pt.y = e.clientY;
    return pt.matrixTransform(m.inverse());
  };
  const beginDrag = (e, kind, id, mode) => {
    if (e.button !== undefined && e.button !== 0) return;
    e.preventDefault(); e.stopPropagation();
    setSelected({ kind, id }); lastKey.current = null;
    const list = kind === "group" ? draft.groups : draft.nodes;
    const it = list.find((i) => i.id === id);
    if (!it) return;
    const d = { mode, kind, id, base: draft, start: svgPoint(e), orig: { x: it.x, y: it.y, w: it.w, h: it.h }, carry: kind === "group" && mode === "move" ? nodesInside(draft, it) : [], moved: false };
    dragRef.current = d;
    const move = (ev) => {
      const p = svgPoint(ev), dx = p.x - d.start.x, dy = p.y - d.start.y;
      if (Math.abs(dx) + Math.abs(dy) > 3) d.moved = true;
      if (!d.moved) return;
      setDraft(d.mode === "move" ? moveItem(d.base, d.kind, d.id, d.orig.x + dx, d.orig.y + dy, d.carry) : resizeItem(d.base, d.kind, d.id, d.orig.w + dx, d.orig.h + dy));
    };
    const up = () => {
      window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); window.removeEventListener("pointercancel", up);
      if (d.moved) setPast((p) => [...p.slice(-49), d.base]);
      dragRef.current = null;
    };
    window.addEventListener("pointermove", move); window.addEventListener("pointerup", up); window.addEventListener("pointercancel", up);
  };

  if (state.loading) return <div style={{ fontSize: 13, color: "#888", padding: "2rem 0" }}>Cargando organigrama…</div>;
  if (state.error) return <div className="spicy-card" style={{ color: "#C42F2F", fontSize: 13 }}>No se pudo cargar el organigrama: {state.error}</div>;
  if (!org) return <div className="spicy-card" style={{ fontSize: 13, color: "#888" }}>Todavía no hay un organigrama cargado.</div>;

  const sel = selected;
  const meta = (k) => (e) => commit({ ...draft, [k]: e.target.value }, "meta-" + k);
  const btn = (extra) => ({ fontSize: 13, ...extra });

  return (
    <>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 12, flexWrap: "wrap", marginBottom: 14 }}>
        <div style={{ flex: 1, minWidth: 260 }}>
          {editing ? (
            <>
              <input className="spicy-input" aria-label="Título" style={{ fontSize: 20, fontWeight: 700, width: "100%", boxSizing: "border-box", marginBottom: 6 }} value={draft.title} onChange={meta("title")} />
              <input className="spicy-input" aria-label="Subtítulo" style={{ width: "100%", boxSizing: "border-box" }} value={draft.subtitle} onChange={meta("subtitle")} />
            </>
          ) : (
            <>
              <div style={{ fontSize: 22, fontWeight: 700, color: "#111" }}>{org.title}</div>
              {org.subtitle && <div style={{ fontSize: 15, color: "#555", marginTop: 4 }}>{org.subtitle}</div>}
            </>
          )}
        </div>
        {canEdit && !editing && <button type="button" className="spicy-btn-primary" onClick={startEdit}>✏️ Editar organigrama</button>}
        {editing && (
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
            <button type="button" className="spicy-btn-secondary" style={btn()} onClick={() => { const r = addNode(draft); commit(r.org); setSelected({ kind: "node", id: r.id }); }}>+ Caja</button>
            <button type="button" className="spicy-btn-secondary" style={btn()} onClick={() => { const r = addGroup(draft); commit(r.org); setSelected({ kind: "group", id: r.id }); }}>+ Marco</button>
            <button type="button" className="spicy-btn-secondary" style={btn()} disabled={!past.length} onClick={undo}>↶ Deshacer</button>
            <button type="button" className="spicy-btn-secondary" style={btn()} onClick={cancelEdit}>Cancelar</button>
            <button type="button" className="spicy-btn-primary" disabled={saving || !dirty} onClick={save}>{saving ? "Guardando…" : "Guardar cambios"}</button>
          </div>
        )}
      </div>
      {msg && <div role="status" style={{ fontSize: 13, margin: "0 0 12px", color: msg.startsWith("Guardado") ? "#166534" : "#C42F2F" }}>{msg}</div>}

      <div style={{ display: "flex", gap: 16, alignItems: "flex-start", flexWrap: "wrap" }}>
        <div className="spicy-card" style={{ flex: "1 1 640px", minWidth: 0, overflowX: "auto", paddingTop: 34, marginBottom: 0 }}>
          <OrgChart org={org} edit={editing} selected={sel} svgRef={svgRef} onDown={(e, k, id) => beginDrag(e, k, id, "move")} onResizeDown={(e, k, id) => beginDrag(e, k, id, "resize")} onBlankDown={() => setSelected(null)} />
          {editing
            ? <input className="spicy-input" aria-label="Leyenda" placeholder="Leyenda (opcional)" style={{ width: "100%", boxSizing: "border-box", marginTop: 12, fontSize: 12 }} value={draft.legend} onChange={meta("legend")} />
            : org.legend && <div style={{ fontSize: 12, color: "#777", marginTop: 12 }}>{org.legend}</div>}
        </div>
        {editing && (
          <div className="spicy-card" style={{ flex: "0 0 300px", maxWidth: "100%", marginBottom: 0 }}>
            <OrgPanel org={draft} selected={sel}
              onNode={(patch) => commit(updateNode(draft, sel.id, patch))}
              onNodeText={(text, bold) => commit(setNodeText(draft, sel.id, text, bold), "text-" + (sel && sel.id))}
              onGroup={(patch) => commit(updateGroup(draft, sel.id, patch), "group-" + (sel && sel.id))}
              onSize={(w, h) => commit(resizeItem(draft, sel.kind, sel.id, w, h))}
              onRemove={() => { commit(sel.kind === "group" ? removeGroup(draft, sel.id) : removeNode(draft, sel.id)); setSelected(null); }}
              onAddEdge={(from, to, dashed) => commit(addEdge(draft, from, to, dashed))}
              onToggleDashed={(id) => commit(toggleEdgeDashed(draft, id))}
              onRemoveEdge={(id) => commit(removeEdge(draft, id))} />
          </div>
        )}
      </div>
      {state.at && !editing && <div style={{ fontSize: 11, color: "#aaa", marginTop: 8 }}>Última actualización: {fecha(state.at)}</div>}
      {isAdmin && !editing && <OrgEditors sb={sb} allUsers={allUsers} editorIds={editorIds} onChanged={load} />}
    </>
  );
}
