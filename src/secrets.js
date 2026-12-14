// Detección básica de contraseñas/tokens/API keys en texto libre, para avisar antes de guardar (no bloquea, solo sugiere el gestor de contraseñas).
// Lo usan las Notas (App.jsx) y "Accesos y notas" de la ficha del usuario (admin/AccesosTab.jsx).
const SECRET_PATTERNS = [
  /\b(password|contraseñ?a|pass|pwd)\s*[:=]/i,
  /\bsk_(live|test)_[A-Za-z0-9]{10,}/,
  /\bAKIA[0-9A-Z]{16}/,
  /\bEAAG[A-Za-z0-9]{20,}/,
  /\bgh[pousr]_[A-Za-z0-9]{20,}/,
  /\b(api[_-]?key|apikey|secret|token)\s*[:=]\s*\S{8,}/i,
  /\bBearer\s+[A-Za-z0-9\-_.]{20,}/,
];
export function looksLikeSecret(text) {
  return !!text && SECRET_PATTERNS.some((re) => re.test(text));
}
