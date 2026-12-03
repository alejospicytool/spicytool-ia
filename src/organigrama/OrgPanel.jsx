// Panel lateral del editor: propiedades de lo seleccionado (caja o marco) y sus flechas.
import { useState } from "react";
import { nodeText, nodeBoldFirst } from "./orgLayout.js";

const lbl = { fontSize: 12, color: "#666", fontWeight: 500, display: "block", marginBottom: 10 };
const inp = { width: "100%", marginTop: 4, boxSizing: "border-box" };
const nombreDe = (n) => (n && n.lines[0] && n.lines[0].t) || "(sin texto)";

export default function OrgPanel({ org, selected, onNode, onNodeText, onGroup, onRemove, onAddEdge, onToggleDashed, onRemoveEdge, onSize }) {
  const [otro, setOtro] = useState("");
  const [dir, setDir] = useState("sale");
  const [punteada, setPunteada] = useState(false);
  if (!selected) {
    return <div style={{ fontSize: 13, color: "#888", lineHeight: 1.5 }}>Tocá una caja o un marco para editarlo. Arrastralo para moverlo; el cuadradito de la esquina inferior derecha cambia el tamaño.</div>;
  }
  if (selected.kind === "group") {
    const g = org.groups.find((x) => x.id === selected.id);
    if (!g) return null;
    return (
      <div>
        <div style={{ fontSize: 14, fontWeight: 700, marginBottom: 10 }}>Marco</div>
        <label style={lbl}>Título<input className="spicy-input" style={inp} value={g.label} onChange={(e) => onGroup({ label: e.target.value })} /></label>
        <div style={{ display: "flex", gap: 8 }}>
          <label style={{ ...lbl, flex: 1 }}>Ancho<input key={"gw" + g.w} className="spicy-input" type="number" min="60" style={inp} defaultValue={g.w} onBlur={(e) => onSize(+e.target.value || g.w, g.h)} /></label>
          <label style={{ ...lbl, flex: 1 }}>Alto<input key={"gh" + g.h} className="spicy-input" type="number" min="36" style={inp} defaultValue={g.h} onBlur={(e) => onSize(g.w, +e.target.value || g.h)} /></label>
        </div>
        <div style={{ fontSize: 12, color: "#888", marginBottom: 10 }}>Al mover el marco se mueven con él las cajas que tiene adentro.</div>
        <button type="button" className="spicy-btn-secondary" onClick={onRemove}>Eliminar marco</button>
      </div>
    );
  }
  const n = org.nodes.find((x) => x.id === selected.id);
  if (!n) return null;
  const nombre = (id) => nombreDe(org.nodes.find((x) => x.id === id));
  const mias = org.edges.filter((e) => e.from === n.id || e.to === n.id);
  const candidatas = org.nodes.filter((x) => x.id !== n.id);
  return (
    <div>
      <div style={{ fontSize: 14, fontWeight: 700, marginBottom: 10 }}>Caja</div>
      <label style={lbl}>Texto (una línea por renglón)
        <textarea className="spicy-input" rows={Math.max(3, n.lines.length + 1)} style={{ ...inp, fontFamily: "inherit", resize: "vertical" }} value={nodeText(n)} onChange={(e) => onNodeText(e.target.value, nodeBoldFirst(n))} />
      </label>
      <label style={{ ...lbl, display: "flex", alignItems: "center", gap: 6 }}><input type="checkbox" checked={nodeBoldFirst(n)} onChange={(e) => onNodeText(nodeText(n), e.target.checked)} /> Primera línea en negrita</label>
      <div style={{ display: "flex", gap: 8 }}>
        <label style={{ ...lbl, flex: 1 }}>Color
          <select className="spicy-select" style={inp} value={n.tone} onChange={(e) => onNode({ tone: e.target.value })}>
            <option value="green">Verde · persona</option>
            <option value="orange">Naranja · dirección</option>
            <option value="vacant">Sin relleno · vacante</option>
          </select>
        </label>
        <label style={{ ...lbl, flex: 1 }}>Texto
          <select className="spicy-select" style={inp} value={n.align} onChange={(e) => onNode({ align: e.target.value })}>
            <option value="center">Centrado</option>
            <option value="left">A la izquierda</option>
          </select>
        </label>
      </div>
      <div style={{ display: "flex", gap: 8 }}>
        <label style={{ ...lbl, flex: 1 }}>Ancho<input key={"nw" + n.w} className="spicy-input" type="number" min="60" style={inp} defaultValue={n.w} onBlur={(e) => onSize(+e.target.value || n.w, n.h)} /></label>
        <label style={{ ...lbl, flex: 1 }}>Alto<input key={"nh" + n.h} className="spicy-input" type="number" min="36" style={inp} defaultValue={n.h} onBlur={(e) => onSize(n.w, +e.target.value || n.h)} /></label>
      </div>

      <div style={{ fontSize: 13, fontWeight: 700, margin: "6px 0 6px" }}>Flechas</div>
      {mias.length === 0 && <div style={{ fontSize: 12, color: "#999", marginBottom: 6 }}>Esta caja no tiene flechas.</div>}
      {mias.map((e) => (
        <div key={e.id} style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, padding: "4px 0", borderBottom: "1px solid #F0F0F0" }}>
          <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{e.from === n.id ? "→ " + nombre(e.to) : "← " + nombre(e.from)}</span>
          <label title="Línea punteada = apoyo parcial" style={{ display: "flex", alignItems: "center", gap: 3, color: "#666" }}><input type="checkbox" checked={!!e.dashed} onChange={() => onToggleDashed(e.id)} />punteada</label>
          <button type="button" aria-label="Quitar flecha" onClick={() => onRemoveEdge(e.id)} style={{ border: "none", background: "none", cursor: "pointer", color: "#C42F2F", fontSize: 15 }}>×</button>
        </div>
      ))}
      {candidatas.length > 0 && (
        <div style={{ marginTop: 8, display: "grid", gap: 6 }}>
          <div style={{ display: "flex", gap: 6 }}>
            <select className="spicy-select" aria-label="Dirección de la flecha" value={dir} onChange={(e) => setDir(e.target.value)} style={{ flex: 1 }}>
              <option value="sale">Flecha desde esta caja hacia…</option>
              <option value="llega">Flecha hacia esta caja desde…</option>
            </select>
          </div>
          <div style={{ display: "flex", gap: 6 }}>
            <select className="spicy-select" aria-label="La otra caja" value={otro} onChange={(e) => setOtro(e.target.value)} style={{ flex: 1 }}>
              <option value="">Elegí una caja</option>
              {candidatas.map((x) => <option key={x.id} value={x.id}>{nombreDe(x)}</option>)}
            </select>
            <label style={{ display: "flex", alignItems: "center", gap: 3, fontSize: 12, color: "#666" }}><input type="checkbox" checked={punteada} onChange={(e) => setPunteada(e.target.checked)} />punteada</label>
          </div>
          <button type="button" className="spicy-btn-secondary" disabled={!otro} onClick={() => { if (dir === "sale") onAddEdge(n.id, otro, punteada); else onAddEdge(otro, n.id, punteada); setOtro(""); setPunteada(false); }}>Agregar flecha</button>
        </div>
      )}
      <div style={{ marginTop: 14 }}><button type="button" className="spicy-btn-secondary" style={{ color: "#C42F2F" }} onClick={onRemove}>Eliminar caja</button></div>
    </div>
  );
}
