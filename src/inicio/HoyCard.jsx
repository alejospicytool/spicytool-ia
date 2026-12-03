// Panel "Para hacer hoy" del Inicio: lo vencido y lo de hoy de la persona (tareas, seguimientos, Onboarding, CRM, bloqueantes), separado en
// secciones (bloqueantes / vencido / para hoy) y con botones para filtrar por tipo. La lógica de qué entra y en qué orden está en inicioLogic.js.
import { useState } from "react";
import { KINDS, agendaResumen, agendaGrupos } from "./inicioLogic.js";
import CuadroItem from "./CuadroItem.jsx";
import { GRILLA_CUADROS } from "./cuadrosStyle.js";

const RED = "#EF3E3E";
const TONOS = {
  bloqueante: { bg: "#FEF0F0", fg: "#C42F2F", border: "#F8CFCF" },
  vencida: { bg: "#FEF0F0", fg: "#C42F2F", border: "#F8CFCF" },
  hoy: { bg: "#FEF6DA", fg: "#8A6100", border: "#F5E3A1" },
};

export default function HoyCard({ agenda, equipoOnboarding = 0, onOpen, max = 8 }) {
  const [all, setAll] = useState(false);
  const [tipo, setTipo] = useState("");
  const tipos = Object.keys(KINDS).filter((k) => agenda.porTipo[k] > 0);
  const elegido = tipos.includes(tipo) ? tipo : "";
  const grupos = agendaGrupos(agenda, elegido);
  const visibles = grupos.reduce((n, g) => n + g.items.length, 0);
  // "Ver las N restantes": se recorta por cantidad total, de arriba hacia abajo, sin partir el orden de las secciones.
  const limite = all ? Infinity : max;
  const recortados = grupos.map((g, i) => {
    const desde = grupos.slice(0, i).reduce((n, x) => n + x.items.length, 0);
    return { ...g, items: g.items.slice(0, Math.max(0, limite - desde)) };
  }).filter((g) => g.items.length > 0);
  const hot = agenda.vencidas > 0 || agenda.bloqueantes > 0;
  const pill = (activo) => ({ cursor: "pointer", border: `1px solid ${activo ? "#111" : "#E5E5E5"}`, background: activo ? "#111" : "#fff", color: activo ? "#fff" : "#555", borderRadius: 16, padding: "4px 12px", fontSize: 12, fontWeight: 600, fontFamily: "inherit" });
  return (
    <div id="inicio-hoy" style={{ marginBottom: 26, scrollMarginTop: 70 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 8, flexWrap: "wrap", marginBottom: 12 }}>
        <span style={{ fontSize: 17, fontWeight: 700, color: "#111" }}>Para hacer hoy</span>
        <span style={{ fontSize: 13, color: agenda.total === 0 ? "#166534" : hot ? "#C42F2F" : "#666" }}>{agendaResumen(agenda)}</span>
      </div>
      {tipos.length > 1 && (
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 12 }} role="group" aria-label="Filtrar por tipo">
          <button type="button" style={pill(elegido === "")} aria-pressed={elegido === ""} onClick={() => setTipo("")}>Todo · {agenda.total}</button>
          {tipos.map((k) => (
            <button key={k} type="button" style={pill(elegido === k)} aria-pressed={elegido === k} onClick={() => setTipo(k)}>{KINDS[k].icon} {KINDS[k].label} · {agenda.porTipo[k]}</button>
          ))}
        </div>
      )}
      {tipos.length === 1 && (
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 12 }}>
          <span className="spicy-badge-gray">{KINDS[tipos[0]].icon} {KINDS[tipos[0]].label} · {agenda.porTipo[tipos[0]]}</span>
        </div>
      )}
      {recortados.map((g) => {
        const t = TONOS[g.key];
        return (
          <div key={g.key} style={{ marginBottom: 14 }}>
            <div style={{ display: "flex", alignItems: "baseline", gap: 6, fontSize: 11, fontWeight: 700, color: t.fg, textTransform: "uppercase", letterSpacing: 0.4, margin: "4px 0 8px" }}>
              {g.title}<span style={{ fontWeight: 500, color: "#999", textTransform: "none", letterSpacing: 0 }}>{g.hint ? `· ${g.hint}` : ""}</span>
            </div>
            <div style={GRILLA_CUADROS}>
              {g.items.map((it) => (
                <CuadroItem key={it.key} icon={KINDS[it.kind].icon} title={it.title} sub={it.sub} badge={it.label} tone={t} strong={g.key === "bloqueante"} onClick={() => onOpen(it)} />
              ))}
            </div>
          </div>
        );
      })}
      {visibles > max && (
        <button onClick={() => setAll((v) => !v)} style={{ marginTop: 4, fontSize: 12, color: RED, background: "none", border: "none", cursor: "pointer", fontWeight: 600, padding: 0 }}>
          {all ? "Ver menos" : `Ver las ${visibles - max} restantes`}
        </button>
      )}
      {equipoOnboarding > 0 && <div style={{ fontSize: 12, color: "#999", marginTop: 8 }}>El resto del equipo tiene {equipoOnboarding} paso{equipoOnboarding === 1 ? "" : "s"} de Onboarding más para hoy o vencido{equipoOnboarding === 1 ? "" : "s"}.</div>}
    </div>
  );
}
