// Cabecera del Inicio: saludo, fecha, una frase amable y los cuadrados con lo que importa de un vistazo (ver tilesInicio en inicioLogic.js).
// Cada cuadrado se toca: `onTile(tile)` decide a dónde lleva.
const fechaLarga = (d) => d.toLocaleDateString("es-AR", { weekday: "long", day: "numeric", month: "long", timeZone: "America/Argentina/Buenos_Aires" });
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

const TONES = {
  red: { bg: "#FEF0F0", border: "#F8CFCF", fg: "#C42F2F", icon: "#FFDADA" },
  amber: { bg: "#FEF6DA", border: "#F5E3A1", fg: "#8A6100", icon: "#FCEBB0" },
  green: { bg: "#EDFAF3", border: "#BFE9D2", fg: "#166534", icon: "#CDF1DE" },
  neutral: { bg: "#fff", border: "#EBEBEB", fg: "#111", icon: "#F4F4F5" },
};

export default function InicioHeader({ nombre, ahora = new Date(), tiles = [], frase = "", onTile = () => {} }) {
  return (
    <div style={{ marginBottom: 22 }}>
      <div style={{ fontSize: 24, fontWeight: 700, color: "#111" }}>Hola{nombre ? `, ${nombre}` : ""} 👋</div>
      <div style={{ fontSize: 13, color: "#888" }}>{cap(fechaLarga(ahora))}</div>
      {frase ? <div style={{ fontSize: 14, color: "#555", marginTop: 6, marginBottom: 16 }}>{frase}</div> : <div style={{ height: 14 }} />}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(170px, 1fr))", gap: 12 }}>
        {tiles.map((t) => {
          const c = TONES[t.tone] || TONES.neutral;
          const activo = t.value > 0 || t.tone === "green";
          return (
            <div key={t.key} onClick={() => onTile(t)} role="button" tabIndex={0} className="spicy-cuadro"
              onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onTile(t); } }}
              style={{ cursor: "pointer", aspectRatio: "1 / 1", minHeight: 150, display: "flex", flexDirection: "column", padding: 16, borderRadius: 20, background: activo ? c.bg : "#fff", border: `1px solid ${activo ? c.border : "#EBEBEB"}`, boxShadow: "0 1px 2px rgba(0,0,0,0.03)" }}>
              <span aria-hidden="true" style={{ width: 38, height: 38, borderRadius: 13, background: activo ? c.icon : "#F4F4F5", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 19 }}>{t.icon}</span>
              <span style={{ flex: 1 }} />
              <span style={{ fontSize: 38, fontWeight: 700, lineHeight: 1, color: activo ? c.fg : "#111" }}>{t.value}</span>
              <span style={{ fontSize: 13, fontWeight: 600, color: "#222", marginTop: 6 }}>{t.label}</span>
              {t.sub ? <span style={{ fontSize: 11, color: "#888", marginTop: 2, display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden" }}>{t.sub}</span> : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}
