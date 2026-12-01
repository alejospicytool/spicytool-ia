// Tarjeta del Inicio con lo que hay para mirar en Métricas: precios nuevos sin clasificar (no suman al MRR) y bajas programadas. No ocupa lugar si no hay nada.
import { fmtDiaCorto } from "../revenue/proximoCobro.js";

const AMBER = "#D97706";
const usd = (n) => "USD " + Number(n || 0).toLocaleString("es-AR", { maximumFractionDigits: 0 });
const link = { fontSize: 12, color: "#EF3E3E", background: "none", border: "none", cursor: "pointer", fontWeight: 600, padding: 0 };
const cuando = (d) => (d < 0 ? `hace ${-d} ${d === -1 ? "día" : "días"}` : d === 0 ? "hoy" : d === 1 ? "mañana" : `en ${d} días`);

export default function MetricasAvisosCard({ info, onOpenPlans, onOpenChurn }) {
  if (!info || info.total === 0) return null;
  const { bajas, precios } = info;
  return (
    <div className="spicy-card" style={{ marginBottom: 16, borderLeft: `4px solid ${AMBER}` }}>
      <div style={{ fontSize: 15, fontWeight: 700, color: "#111", marginBottom: 10 }}>📊 Para revisar en Métricas</div>
      {precios.length > 0 && (
        <div style={{ marginBottom: bajas.count ? 14 : 0 }}>
          <div style={{ fontSize: 12, color: "#666", marginBottom: 4 }}>Precios nuevos sin clasificar: ya tienen clientes pero <b>no suman al MRR</b> hasta que los clasifiques.</div>
          {precios.map((p) => (
            <div key={p.priceId} className="spicy-table-row" style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <span style={{ flex: 1, minWidth: 0, fontSize: 13, color: "#111", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{p.name}</span>
              <span style={{ flexShrink: 0, fontSize: 11, color: "#999" }}>{p.customers} {p.customers === 1 ? "cliente" : "clientes"}</span>
              <span style={{ flexShrink: 0, fontSize: 12, fontWeight: 600, color: AMBER }}>{p.currency} {Number(p.monthly).toLocaleString("es-AR", { maximumFractionDigits: 0 })}/mes</span>
            </div>))}
          <button onClick={onOpenPlans} style={{ ...link, marginTop: 6 }}>Clasificar en Planes →</button>
        </div>
      )}
      {bajas.count > 0 && (
        <div>
          <div style={{ fontSize: 12, color: "#666", marginBottom: 4 }}>Bajas programadas: siguen sumando MRR hasta su fecha, y ahí figuran como churn{bajas.mrr ? ` (se van ${usd(bajas.mrr)} de MRR)` : ""}.</div>
          {bajas.items.map((b) => (
            <div key={b.id} className="spicy-table-row" style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <span style={{ flex: 1, minWidth: 0, fontSize: 13, color: "#111", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{b.name}</span>
              <span style={{ flexShrink: 0, fontSize: 11, color: "#999" }}>{fmtDiaCorto(b.date)} · {cuando(b.days)}</span>
              <span style={{ flexShrink: 0, fontSize: 12, fontWeight: 600, color: "#EF3E3E" }}>{b.mrr == null ? "—" : "−" + usd(b.mrr)}</span>
            </div>))}
          <button onClick={onOpenChurn} style={{ ...link, marginTop: 6 }}>Ver en Churn →</button>
        </div>
      )}
    </div>
  );
}
