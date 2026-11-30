// Tarjeta "Cobros rechazados" del Inicio (solo para quien ve Métricas). No ocupa lugar si no hay nada pendiente.
import { useState } from "react";
import { diasLabel } from "./cobrosLogic.js";

const RED = "#EF3E3E";

export default function CobrosCard({ info, onOpenAll, max = 5 }) {
  const [all, setAll] = useState(false);
  if (!info || info.count === 0) return null;
  const rows = all ? info.items : info.items.slice(0, max);
  return (
    <div className="spicy-card" style={{ marginBottom: 16, borderLeft: `4px solid ${RED}` }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 8, flexWrap: "wrap", marginBottom: 10 }}>
        <span style={{ fontSize: 15, fontWeight: 700, color: "#111" }}>⚠️ Cobros rechazados</span>
        <span style={{ fontSize: 13, color: "#666" }}>{info.count} {info.count === 1 ? "cobro" : "cobros"} para recuperar</span>
      </div>
      {rows.map((it) => (
        <div key={it.id} onClick={onOpenAll} className="spicy-table-row" style={{ cursor: "pointer", display: "flex", alignItems: "center", gap: 8 }}>
          <span style={{ flex: 1, minWidth: 0, fontSize: 13, color: "#111", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{it.name}</span>
          <span style={{ flexShrink: 0, fontSize: 11, color: "#999" }}>{it.reason} · {diasLabel(it.days)}{it.charge ? " · sin factura" : ""}</span>
          <span style={{ flexShrink: 0, fontSize: 12, fontWeight: 600, color: RED }}>{it.amount.toLocaleString("es-AR", { maximumFractionDigits: 2 })} {it.currency}</span>
        </div>
      ))}
      <div style={{ display: "flex", gap: 14, marginTop: 8, flexWrap: "wrap" }}>
        {info.items.length > max && (
          <button onClick={() => setAll((v) => !v)} style={{ fontSize: 12, color: RED, background: "none", border: "none", cursor: "pointer", fontWeight: 600, padding: 0 }}>{all ? "Ver menos" : `Ver los ${info.items.length - max} restantes`}</button>
        )}
        <button onClick={onOpenAll} style={{ fontSize: 12, color: RED, background: "none", border: "none", cursor: "pointer", fontWeight: 600, padding: 0 }}>Abrir Pagos fallidos →</button>
      </div>
    </div>
  );
}
