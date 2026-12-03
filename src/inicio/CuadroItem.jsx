// Un cuadrado del Inicio para una cosa concreta (una tarea, un ticket, un paso de Onboarding): ícono arriba, el título en el medio y abajo
// el detalle y una etiqueta. Se usa en "Para hacer hoy" y en "Mis pendientes" para que todo el Inicio sea una grilla de cuadrados.
export default function CuadroItem({ icon, title, sub, badge, tone = { bg: "#F4F4F5", fg: "#555", border: "#EBEBEB" }, strong = false, fresh = false, onClick }) {
  const key = (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onClick(); } };
  return (
    <div onClick={onClick} role="button" tabIndex={0} onKeyDown={key} className="spicy-cuadro"
      style={{ position: "relative", cursor: "pointer", aspectRatio: "1 / 0.85", minHeight: 140, display: "flex", flexDirection: "column", gap: 8, padding: 14, borderRadius: 16, background: "#fff", border: `1px solid ${tone.border}`, boxShadow: "0 1px 2px rgba(0,0,0,0.03)" }}>
      {fresh && <span title="Cambió desde tu última visita" style={{ position: "absolute", top: 10, right: 10, width: 8, height: 8, borderRadius: "50%", background: "#EF3E3E" }} />}
      <span aria-hidden="true" style={{ flexShrink: 0, width: 34, height: 34, borderRadius: 12, background: tone.bg, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 17 }}>{icon || "•"}</span>
      <span style={{ flex: 1, minWidth: 0, fontSize: 14, lineHeight: 1.3, fontWeight: strong ? 700 : 600, color: strong ? "#C42F2F" : "#111", display: "-webkit-box", WebkitLineClamp: 3, WebkitBoxOrient: "vertical", overflow: "hidden", wordBreak: "break-word" }}>{title}</span>
      <span style={{ display: "flex", flexDirection: "column", gap: 4, alignItems: "flex-start", minWidth: 0 }}>
        {sub ? <span style={{ fontSize: 11, color: "#999", maxWidth: "100%", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{sub}</span> : null}
        {badge ? <span style={{ fontSize: 11, fontWeight: 600, padding: "2px 8px", borderRadius: 10, background: tone.bg, color: tone.fg, maxWidth: "100%", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{badge}</span> : null}
      </span>
    </div>
  );
}
