import { useEffect, useState } from "react";
import { avisosMetricas } from "../revenue/avisosMetricas.js";

const LIVE = ["active", "past_due", "trialing"];
const chunks = (list, n) => { const out = []; for (let i = 0; i < list.length; i += n) out.push(list.slice(i, i + n)); return out; };

// Lee una vez (solo si la persona puede ver Métricas) las bajas programadas y los precios nuevos sin clasificar; null mientras carga o si falla.
// Es un extra del Inicio: si algo falla, el Inicio se ve igual, sin la tarjeta.
export function useAvisosMetricas(sb, enabled) {
  const [data, setData] = useState(null);
  useEffect(() => {
    if (!enabled || !sb) return undefined;
    let alive = true;
    (async () => {
      const [s, p] = await Promise.all([
        sb.from("rev_subscriptions").select("id,customer_key,status,currency,items,discount,cancel_at_period_end,current_period_end").in("status", LIVE),
        sb.from("rev_plans").select("price_id,name,category,counts_in_mrr,por_revisar"),
      ]);
      if (s.error || p.error || !s.data || !p.data) return;
      const keys = [...new Set(s.data.filter((x) => x.cancel_at_period_end).map((x) => x.customer_key))];
      const customers = [];
      for (const part of chunks(keys, 80)) { const c = await sb.from("rev_customers").select("key,name,email,mrr").in("key", part); customers.push(...(c.data || [])); }
      if (alive) setData({ subs: s.data, plans: p.data, customers });
    })().catch(() => { /* extra del Inicio */ });
    return () => { alive = false; };
  }, [sb, enabled]);
  return data ? avisosMetricas({ ...data, now: new Date() }) : null;
}
