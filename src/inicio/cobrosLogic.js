// Cobros rechazados para el Inicio. Todo puro (sin red) para poder probarlo; lo lee useCobrosRechazados.js y lo dibuja CobrosCard.jsx.
// Usa la misma regla que la pantalla Métricas → Pagos fallidos (failuresSummary): facturas de clientes con suscripción viva + cobros sin factura de los últimos 30 días.
import { failuresSummary, liveCustomerKeys, reasonText } from "../revenue/revenueMetrics.js";

// failures: filas de rev_payment_failures · customers: rev_customers · subs: suscripciones (solo hace falta customer_key y status).
// Devuelve { count, items } con lo más reciente primero. items: { id, name, amount, currency, reason, days, charge }.
export function cobrosRechazados({ failures = [], customers = [], subs = [], now = new Date() } = {}) {
  const fs = failuresSummary({ failures, customers, liveKeys: liveCustomerKeys(subs), now });
  const items = [...fs.open]
    .sort((a, b) => (a.first_failed_at < b.first_failed_at ? 1 : -1))
    .map((f) => ({
      id: f.invoice_id,
      name: (f.customer && (f.customer.name || f.customer.email)) || f.customer_key,
      amount: Number(f.amount_due) || 0, currency: String(f.currency || "usd").toUpperCase(),
      reason: reasonText(f), days: f.daysOpen, charge: f.kind === "charge",
    }));
  return { count: items.length, items };
}

export const diasLabel = (d) => (d <= 0 ? "hoy" : d === 1 ? "hace 1 día" : `hace ${d} días`);
