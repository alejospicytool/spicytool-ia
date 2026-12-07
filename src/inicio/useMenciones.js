import { useCallback, useState } from "react";
import { useAsync } from "../admin/adminHooks.js";
import { DIAS_MENCIONES, mencionesPendientes } from "./mencionesLogic.js";

const keyVisto = (meId) => "menciones-vistas:" + meId;
const leerVisto = (meId) => { try { return localStorage.getItem(keyVisto(meId)) || ""; } catch { return ""; } };

// Menciones de los últimos 14 días en comentarios del CRM (solo si la persona ve el CRM). Es un extra del Inicio: si algo falla, no se muestra la tarjeta.
// "Marcar como vistas" se guarda en este navegador (no hace falta una tabla para algo tan chico).
export function useMenciones(sb, meId, enabled) {
  const [visto, setVisto] = useState(() => (meId ? leerVisto(meId) : ""));
  const q = useAsync(async () => {
    if (!enabled || !sb || !meId) return { rows: [], nombres: {} };
    const desde = new Date(Date.now() - DIAS_MENCIONES * 864e5).toISOString();
    const c = await sb.from("crm_deal_comments").select("id,deal_id,author_id,author_name,author_email,body,mentions,created_at").contains("mentions", [meId]).gte("created_at", desde).order("created_at", { ascending: false }).limit(50);
    if (c.error) throw c.error;
    const ids = [...new Set((c.data || []).map((r) => r.deal_id))];
    const nombres = {};
    if (ids.length) {
      const d = await sb.from("crm_deals").select("id,empresa:data->>empresa").in("id", ids);
      (d.data || []).forEach((r) => { nombres[r.id] = r.empresa; });
    }
    return { rows: c.data || [], nombres };
  }, "menciones:" + meId + ":" + enabled);
  const items = q.data ? mencionesPendientes(q.data.rows, { meId, visto, nombres: q.data.nombres }) : [];
  const marcarVistas = useCallback(() => {
    const ahora = new Date().toISOString();
    try { localStorage.setItem(keyVisto(meId), ahora); } catch { /* sin storage: queda solo en esta pantalla */ }
    setVisto(ahora);
  }, [meId]);
  return { items, marcarVistas };
}
