// Panel "Para hacer hoy" del Inicio: una sola lista con lo vencido y lo de hoy de la persona (tareas, seguimientos, Onboarding, CRM, bloqueantes).
// La lógica de qué entra y en qué orden está en inicioLogic.js; acá solo se dibuja.
import { useState } from "react";
import { KINDS, agendaResumen } from "./inicioLogic.js";

const RED = "#EF3E3E";

const chipStyle = (late, bloq) => ({ flexShrink: 0, fontSize: 11, fontWeight: 600, padding: "2px 8px", borderRadius: 10, background: bloq || late ? "#FEF0F0" : "#FEF6DA", color: bloq || late ? "#C42F2F" : "#8A6100" });

export default function HoyCard({ agenda, equipoOnboarding = 0, onOpen, max = 8 }) {
  const [all, setAll] = useState(false);
  const rows = all ? agenda.items : agenda.items.slice(0, max);
  const hot = agenda.vencidas > 0 || agenda.bloqueantes > 0;
  return (
    <div className="spicy-card" style={{ marginBottom: 16, borderLeft: `4px solid ${agenda.total === 0 ? "#16A34A" : hot ? RED : "#D97706"}` }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 8, flexWrap: "wrap", marginBottom: agenda.total ? 10 : 0 }}>
        <span style={{ fontSize: 15, fontWeight: 700, color: "#111" }}>Para hacer hoy</span>
        <span style={{ fontSize: 13, color: agenda.total === 0 ? "#166534" : "#666" }}>{agendaResumen(agenda)}</span>
      </div>
      {agenda.total > 0 && (
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 10 }}>
          {Object.keys(KINDS).filter((k) => agenda.porTipo[k] > 0).map((k) => (
            <span key={k} className="spicy-badge-gray" title={KINDS[k].label}>{KINDS[k].icon} {KINDS[k].label} · {agenda.porTipo[k]}</span>
          ))}
        </div>
      )}
      {rows.map((it) => (
        <div key={it.key} onClick={() => onOpen(it)} className="spicy-table-row" style={{ cursor: "pointer", display: "flex", alignItems: "center", gap: 8 }}>
          <span aria-hidden="true" title={KINDS[it.kind].label} style={{ flexShrink: 0 }}>{KINDS[it.kind].icon}</span>
          <span style={{ flex: 1, minWidth: 0, fontSize: 13, color: it.kind === "bloqueante" ? RED : "#111", fontWeight: it.kind === "bloqueante" || it.late ? 600 : 400, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{it.title}</span>
          {it.sub ? <span style={{ flexShrink: 0, fontSize: 11, color: "#999" }}>{it.sub}</span> : null}
          {it.label ? <span style={chipStyle(it.late, it.kind === "bloqueante")}>{it.label}</span> : null}
        </div>
      ))}
      {agenda.items.length > max && (
        <button onClick={() => setAll((v) => !v)} style={{ marginTop: 8, fontSize: 12, color: RED, background: "none", border: "none", cursor: "pointer", fontWeight: 600, padding: 0 }}>
          {all ? "Ver menos" : `Ver las ${agenda.items.length - max} restantes`}
        </button>
      )}
      {equipoOnboarding > 0 && <div style={{ fontSize: 12, color: "#999", marginTop: 8 }}>El resto del equipo tiene {equipoOnboarding} paso{equipoOnboarding === 1 ? "" : "s"} de Onboarding más para hoy o vencido{equipoOnboarding === 1 ? "" : "s"}.</div>}
    </div>
  );
}
