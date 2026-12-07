// Tarjeta "Te mencionaron" del Inicio: quién te nombró con @ en un comentario del CRM, en qué negocio y qué dijo. Tocar una abre el negocio.
import { useState } from "react";
import { resumenMenciones } from "./mencionesLogic.js";
import { whenShort } from "../crm/crmComments.js";

export default function MencionesCard({ items, onOpen, onMarcarVistas, max = 5 }) {
  const [todas, setTodas] = useState(false);
  if (!items.length) return null;
  const visibles = todas ? items : items.slice(0, max);
  return (
    <div id="inicio-menciones" style={{ marginBottom: 26, scrollMarginTop: 70 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 8, flexWrap: "wrap", marginBottom: 12 }}>
        <span style={{ fontSize: 17, fontWeight: 700, color: "#111" }}>Te mencionaron</span>
        <span style={{ fontSize: 13, color: "#666", display: "flex", gap: 10, alignItems: "baseline" }}>
          {resumenMenciones(items.length)}
          <button type="button" onClick={onMarcarVistas} style={{ border: "none", background: "none", padding: 0, cursor: "pointer", color: "#C2410C", fontSize: 13, fontWeight: 600 }}>Marcar como vistas</button>
        </span>
      </div>
      <div style={{ display: "grid", gap: 8 }}>
        {visibles.map((m) => (
          <button key={m.id} type="button" onClick={() => onOpen(m)} className="spicy-card"
            style={{ textAlign: "left", cursor: "pointer", display: "grid", gap: 3, padding: "10px 14px", border: "1px solid #F5D9C4", background: "#FFFAF6" }}>
            <span style={{ fontSize: 13, color: "#444" }}><b style={{ color: "#111" }}>{m.quien}</b> te mencionó en <b style={{ color: "#111" }}>{m.empresa}</b> <span style={{ color: "#999" }}>· {whenShort(m.creado)}</span></span>
            <span style={{ fontSize: 13, color: "#666", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{m.texto}</span>
          </button>))}
      </div>
      {items.length > max && <button type="button" onClick={() => setTodas((v) => !v)} style={{ marginTop: 8, border: "none", background: "none", padding: 0, cursor: "pointer", color: "#666", fontSize: 13 }}>{todas ? "Ver menos" : `Ver las ${items.length - max} restantes`}</button>}
    </div>
  );
}
