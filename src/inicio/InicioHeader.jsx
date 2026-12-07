// Cabecera del Inicio: saludo, fecha, una frase amable y los cuadrados con lo que importa de un vistazo (ver tilesInicio en inicioLogic.js).
// Cada cuadrado se toca: `onTile(tile)` decide a dónde lleva.
import { columnasPara } from "./cuadrosStyle.js";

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
      <div className="spicy-tiles" style={{ "--cols": columnasPara(tiles.length) }}>
        {tiles.map((t) => {
          const c = TONES[t.tone] || TONES.neutral;
          const activo = t.value > 0 || t.tone === "green";
          return (
            <div key={t.key} onClick={() => onTile(t)} role="button" tabIndex={0} className="spicy-cuadro"
              onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onTile(t); } }}
              style={{ cursor: "pointer", minHeight: 112, display: "flex", flexDirection: "column", padding: "14px 16px", borderRadius: 16, background: activo ? c.bg : "#fff", border: `1px solid ${activo ? c.border : "#EBEBEB"}`, boxShadow: "0 1px 2px rgba(0,0,0,0.03)" }}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                <span aria-hidden="true" style={{ width: 34, height: 34, borderRadius: 11, background: activo ? c.icon : "#F4F4F5", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 17, flexShrink: 0 }}>{t.icon}</span>
                <span style={{ fontSize: 32, fontWeight: 700, lineHeight: 1, color: activo ? c.fg : "#111" }}>{t.value}</span>
              </div>
              <span style={{ fontSize: 13, fontWeight: 600, color: "#222", marginTop: 10 }}>{t.label}</span>
              {t.sub ? <span style={{ fontSize: 11.5, color: "#888", marginTop: 2, lineHeight: 1.35, display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden" }}>{t.sub}</span> : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}
