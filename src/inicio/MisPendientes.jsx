// "Mis pendientes" del Inicio: tickets, tareas y tareas de dev asignadas a la persona, en una sola tarjeta con pestañas (en vez de tres listas una abajo de otra).
// Cada pestaña recibe sus filas ya armadas: { id, title, chips: [texto], fresh, strong, onClick }.
import { useState } from "react";

const RED = "#EF3E3E";

export default function MisPendientes({ tabs }) {
  const [elegida, setElegida] = useState(null);
  const lista = tabs.filter(Boolean);
  if (!lista.length) return null;
  const tab = lista.find((t) => t.key === elegida) || lista.find((t) => t.rows.length > 0) || lista[0];
  const tabBtn = (t, activo) => ({ cursor: "pointer", border: "none", background: "none", fontFamily: "inherit", fontSize: 13, fontWeight: activo ? 700 : 500, color: activo ? "#111" : "#888", padding: "8px 2px", marginRight: 18, borderBottom: `2px solid ${activo ? RED : "transparent"}` });
  return (
    <div className="spicy-card">
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap", borderBottom: "1px solid #F0F0F0", marginBottom: 12 }}>
        <div style={{ display: "flex", flexWrap: "wrap" }} role="tablist" aria-label="Mis pendientes">
          {lista.map((t) => {
            const activo = t.key === tab.key;
            return <button key={t.key} type="button" role="tab" aria-selected={activo} style={tabBtn(t, activo)} onClick={() => setElegida(t.key)}>{t.label} <span style={{ fontSize: 11, fontWeight: 600, color: t.rows.length ? RED : "#bbb" }}>{t.rows.length}</span></button>;
          })}
        </div>
        {tab.rows.length > 0 && tab.onAll && <button onClick={tab.onAll} style={{ fontSize: 12, color: RED, background: "none", border: "none", cursor: "pointer", fontWeight: 600, padding: 0 }}>Ver todos →</button>}
      </div>
      {tab.rows.length === 0 && <div style={{ fontSize: 13, color: "#bbb", textAlign: "center", padding: "1rem" }}>{tab.empty || "Nada por acá."}</div>}
      <div style={{ display: "grid", gap: 6 }}>
        {tab.rows.map((r) => (
          <div key={r.id} onClick={r.onClick} role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); r.onClick(); } }}
            style={{ cursor: "pointer", display: "flex", alignItems: "center", gap: 10, padding: "9px 12px", borderRadius: 10, background: "#FAFAFA", border: "1px solid #F0F0F0" }}>
            {r.fresh && <span title="Cambió desde tu última visita" style={{ width: 7, height: 7, borderRadius: "50%", background: RED, flexShrink: 0 }} />}
            {r.icon ? <span aria-hidden="true" style={{ flexShrink: 0 }}>{r.icon}</span> : null}
            <span style={{ flex: 1, minWidth: 0, fontSize: 13, color: r.strong ? RED : "#111", fontWeight: r.strong ? 600 : 500, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{r.title}</span>
            {(r.chips || []).map((c) => <span key={c} className="spicy-badge-gray" style={{ flexShrink: 0 }}>{c}</span>)}
          </div>
        ))}
      </div>
    </div>
  );
}
