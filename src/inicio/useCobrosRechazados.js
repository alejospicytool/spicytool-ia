import { useEffect, useState } from "react";
import { cobrosRechazados } from "./cobrosLogic.js";

const LIVE = ["active", "past_due", "trialing"];
const chunks = (list, n) => { const out = []; for (let i = 0; i < list.length; i += n) out.push(list.slice(i, i + n)); return out; };

// Lee una vez los cobros rechazados abiertos (solo si la persona puede ver Métricas) y devuelve { count, items }; null mientras carga o si no hay permiso/falla.
// Es un extra del Inicio: si algo falla, el Inicio se ve igual, sin la tarjeta.
export function useCobrosRechazados(sb, enabled) {
  const [data, setData] = useState(null);
  useEffect(() => {
    if (!enabled || !sb) return undefined;
    let alive = true;
    (async () => {
      const f = await sb.from("rev_payment_failures").select("invoice_id,customer_key,amount_due,currency,failure_code,failure_message,status,kind,first_failed_at,attempt_count,next_attempt_at").eq("status", "open").limit(1000);
      if (f.error || !f.data) return;
      const keys = [...new Set(f.data.map((r) => r.customer_key))];
      const customers = [], subs = [];
      for (const part of chunks(keys, 80)) {
        const [c, s] = await Promise.all([
          sb.from("rev_customers").select("key,name,email,mrr").in("key", part),
          sb.from("rev_subscriptions").select("customer_key,status").in("customer_key", part).in("status", LIVE),
        ]);
        customers.push(...(c.data || [])); subs.push(...(s.data || []));
      }
      if (alive) setData({ failures: f.data, customers, subs });
    })().catch(() => { /* extra del Inicio */ });
    return () => { alive = false; };
  }, [sb, enabled]);
  return data ? cobrosRechazados({ ...data, now: new Date() }) : null;
}
