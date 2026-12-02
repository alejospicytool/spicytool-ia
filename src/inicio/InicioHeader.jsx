// Cabecera del Inicio: saludo, fecha y cuatro números grandes con lo que importa de un vistazo.
const fechaLarga = (d) => d.toLocaleDateString("es-AR", { weekday: "long", day: "numeric", month: "long", timeZone: "America/Argentina/Buenos_Aires" });
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

export default function InicioHeader({ nombre, ahora = new Date(), tiles = [] }) {
  return (
    <div style={{ marginBottom: 18 }}>
      <div style={{ fontSize: 22, fontWeight: 700, color: "#111" }}>Hola{nombre ? `, ${nombre}` : ""} 👋</div>
      <div style={{ fontSize: 13, color: "#888", marginBottom: 14 }}>{cap(fechaLarga(ahora))}</div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 10 }}>
        {tiles.map((t) => (
          <div key={t.label} onClick={t.onClick} role={t.onClick ? "button" : undefined} tabIndex={t.onClick ? 0 : undefined}
            onKeyDown={t.onClick ? (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); t.onClick(); } } : undefined}
            style={{ background: t.value > 0 && t.tone ? t.tone.bg : "#fff", border: `1px solid ${t.value > 0 && t.tone ? t.tone.border : "#EBEBEB"}`, borderRadius: 12, padding: "12px 16px", cursor: t.onClick ? "pointer" : "default" }}>
            <div style={{ fontSize: 26, fontWeight: 700, lineHeight: 1.1, color: t.value > 0 && t.tone ? t.tone.fg : "#111" }}>{t.value}</div>
            <div style={{ fontSize: 12, color: "#666", marginTop: 2 }}>{t.icon} {t.label}</div>
          </div>
        ))}
      </div>
    </div>
  );
}
