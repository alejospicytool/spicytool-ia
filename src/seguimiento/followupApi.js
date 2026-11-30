// Pide al servidor que concilie las tareas de Seguimiento (crea la que toca, finaliza la que ya se cumplió, pasa la tarea al responsable nuevo).
// Es "mejor esfuerzo": si falla o tarda, no molesta (el servidor además lo hace solo cada 10 minutos).
let tokenProvider = null;
export function configureFollowupApi(getToken) { tokenProvider = getToken; }

export async function syncFollowupTasks({ timeoutMs = 8000 } = {}) {
  try {
    const token = tokenProvider ? await tokenProvider() : null;
    if (!token) return null;
    const res = await fetch("/api/admin/followup/sync", { method: "POST", headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(timeoutMs) });
    return res.ok ? await res.json() : null;
  } catch { return null; }
}
