import { useEffect, useState } from "react";
import { loadAll } from "../crm/crmStore.js";
import { createCrm } from "../crm/crmLogic.js";

// Lee el CRM una vez (solo si la persona puede verlo) y devuelve sus tareas/próximas acciones: [] si no es vendedor o todavía no cargó.
export function useCrmItems(sb, me, enabled) {
  const [state, setState] = useState(null);
  useEffect(() => {
    if (!enabled || !sb) return undefined;
    let alive = true;
    loadAll(sb).then(({ state: st }) => { if (alive) setState(st); }).catch(() => { /* el CRM es un extra: si falla, el panel sigue con lo demás */ });
    return () => { alive = false; };
  }, [sb, enabled]);
  if (!state || !state.config) return [];
  const crm = createCrm(state, { now: new Date(), me });
  return crm.mySeller ? crm.taskItems(false, crm.mySeller) : [];
}
