// Lógica pura del panel "Para hacer hoy" del Inicio: junta en UNA lista ordenada lo que le toca a la persona, venga de donde venga
// (Tareas, Seguimiento de clientes, Onboarding, CRM comercial y tickets bloqueantes). Sin React ni Supabase, para poder probarla.
export const KINDS = {
  bloqueante: { label: "Bloqueante", icon: "🚨", section: "tickets" },
  tarea: { label: "Tarea", icon: "✅", section: "tasks" },
  seguimiento: { label: "Seguimiento", icon: "📞", section: "tasks" },
  onboarding: { label: "Onboarding", icon: "🚀", section: "onboarding" },
  crm: { label: "CRM", icon: "💼", section: "crm" },
};
const PRIO = { Alta: 0, Media: 1, Baja: 2 };
// "Stand By" = pausada a propósito: no es algo para hacer hoy.
const OPEN = (t) => !["Finalizado", "Archivado", "Stand By"].includes(t.stage);
const daysBetween = (a, b) => Math.round((Date.parse(b + "T00:00:00Z") - Date.parse(a + "T00:00:00Z")) / 86400000);

// "hace 3 días" / "hoy"
export function lateness(due, today) {
  if (!due) return { late: false, days: 0, label: "" };
  if (due < today) { const d = daysBetween(due, today); return { late: true, days: d, label: `vencida hace ${d} día${d === 1 ? "" : "s"}` }; }
  return { late: false, days: 0, label: due === today ? "hoy" : `hasta el ${due.slice(8, 10)}/${due.slice(5, 7)}` };
}

// Tareas mías que están vencidas o son de hoy. Las que se crean solas desde Seguimiento de clientes se marcan como "seguimiento".
export function agendaTareas(tasks, today) {
  // Abierta y ya empezada: si todavía está en curso es "de hoy"; si ya pasó su fecha de fin es "vencida" (el inicio siempre es anterior al fin).
  return (tasks || []).filter((t) => OPEN(t) && t.start_date && t.end_date && t.start_date <= today)
    .map((t) => {
      const l = lateness(t.end_date, today);
      return { key: "task:" + t.id, kind: t.source === "followup" ? "seguimiento" : "tarea", id: t.id, title: t.title || "Sin título", sub: t.stage, due: t.end_date, prio: PRIO[t.priority] ?? 1, ...l, open: { type: "task", id: t.id } };
    });
}
// Pasos de Onboarding (ya filtrados: los míos, de hoy o vencidos).
export function agendaOnboarding(pasos, today) {
  return (pasos || []).map((r) => {
    const l = lateness(r.proximo_paso_fecha, today);
    return { key: "onb:" + r.id, kind: "onboarding", id: r.id, title: `${r.client_name}: ${r.proximo_paso}`, sub: r.etapa_actual || "", due: r.proximo_paso_fecha, prio: 1, ...l, label: l.late ? `vencido hace ${l.days} día${l.days === 1 ? "" : "s"}` : l.label, open: { type: "onboarding", id: r.id } };
  });
}
// Tareas y próximas acciones del CRM de esta persona (items de crm.taskItems(false, vendedor)): las que no están hechas y son de hoy o vencidas.
export function agendaCrm(items, today) {
  return (items || []).filter((x) => !x.done && x.fecha && x.fecha <= today).map((x) => {
    const l = lateness(x.fecha, today);
    return { key: "crm:" + x.k + ":" + x.id, kind: "crm", id: x.id, title: x.titulo + (x.deal && x.deal.empresa ? ` · ${x.deal.empresa}` : ""), sub: x.hora && !l.late ? x.hora : "", due: x.fecha, prio: 1, ...l, label: l.late ? `vencida hace ${l.days} día${l.days === 1 ? "" : "s"}` : l.label, open: { type: "crm", id: x.k === "deal" ? x.id : "tareas" } };
  });
}
// Tickets bloqueantes abiertos asignados a esta persona: no tienen fecha, pero no pueden esperar.
export function agendaBloqueantes(tickets) {
  return (tickets || []).filter((t) => t.category === "Bloqueante").map((t) => ({ key: "tk:" + t.id, kind: "bloqueante", id: t.id, title: t.title || "Ticket", sub: t.status, due: null, prio: -1, late: false, days: 0, label: "bloqueante", open: { type: "ticket", id: t.id } }));
}

// Orden: bloqueantes, después lo vencido (lo más viejo primero), después lo de hoy (prioridad alta primero). Devuelve { items, vencidas, hoy, bloqueantes }.
export function buildAgenda(parts) {
  const items = [...(parts.bloqueantes || []), ...(parts.tareas || []), ...(parts.onboarding || []), ...(parts.crm || [])];
  const rank = (i) => (i.kind === "bloqueante" ? 0 : i.late ? 1 : 2);
  items.sort((a, b) => rank(a) - rank(b) || (rank(a) === 1 ? a.due.localeCompare(b.due) : 0) || a.prio - b.prio || String(a.title).localeCompare(String(b.title), "es", { sensitivity: "base" }));
  const count = (k) => items.filter((i) => i.kind === k).length;
  return {
    items, total: items.length,
    vencidas: items.filter((i) => i.late).length, hoy: items.filter((i) => !i.late && i.kind !== "bloqueante").length, bloqueantes: count("bloqueante"),
    porTipo: { tarea: count("tarea"), seguimiento: count("seguimiento"), onboarding: count("onboarding"), crm: count("crm"), bloqueante: count("bloqueante") },
  };
}

// Frase de resumen: "Tenés 5 cosas para hoy, 2 vencidas."
export function agendaResumen(a) {
  if (!a.total) return "Estás al día: no tenés nada vencido ni para hoy. 🎉";
  const partes = [`${a.total} cosa${a.total === 1 ? "" : "s"} para hacer`];
  if (a.bloqueantes) partes.push(`${a.bloqueantes} bloqueante${a.bloqueantes === 1 ? "" : "s"}`);
  if (a.vencidas) partes.push(`${a.vencidas} vencida${a.vencidas === 1 ? "" : "s"}`);
  return `Tenés ${partes.join(", ")}.`;
}

// Secciones de "Para hacer hoy", en el orden en que se muestran: primero lo que no puede esperar, después lo atrasado y al final lo de hoy.
export const GRUPOS = [
  { key: "bloqueante", title: "Bloqueantes", hint: "no pueden esperar" },
  { key: "vencida", title: "Vencido", hint: "ya pasó la fecha" },
  { key: "hoy", title: "Para hoy", hint: "" },
];
// Filtra por tipo ("" = todo) y reparte en GRUPOS (sin devolver los grupos vacíos). Conserva el orden de agenda.items.
export function agendaGrupos(agenda, tipo = "") {
  const items = ((agenda && agenda.items) || []).filter((i) => !tipo || i.kind === tipo);
  const grupoDe = (i) => (i.kind === "bloqueante" ? "bloqueante" : i.late ? "vencida" : "hoy");
  return GRUPOS.map((g) => ({ ...g, items: items.filter((i) => grupoDe(i) === g.key) })).filter((g) => g.items.length > 0);
}

// Cómo se saluda a la persona: su nombre cargado o, si no tiene, el inicio de su mail con la primera letra en mayúscula.
export function saludoNombre(me, email) {
  const n = String((me && me.first_name) || "").trim();
  if (n) return n;
  const local = String(email || "").split("@")[0];
  return local ? local.charAt(0).toUpperCase() + local.slice(1) : "";
}

// ── Cuadrados del Inicio ───────────────────────────────────────────────────────────────────────────────────────────
// Cada cosa que importa de un vistazo es un cuadrado: número grande, qué es y una línea corta. tone: red | amber | green | neutral.
// `target` dice a dónde lleva al tocarlo: "hoy" y "pendientes" bajan a esa parte del Inicio; el resto es el nombre de una pantalla.
const nombres = (arr, n = 2) => { const ns = arr.slice(0, n); return ns.join(", ") + (arr.length > n ? ` y ${arr.length - n} más` : ""); };
const usd0 = (n) => "USD " + Number(n || 0).toLocaleString("es-AR", { maximumFractionDigits: 0 });
const diaCorto = (iso) => (iso ? `${String(iso).slice(8, 10)}/${String(iso).slice(5, 7)}` : "");

// agenda: buildAgenda(...) · asignadas: cantidad de tickets, tareas y tareas de dev sin cerrar · seguimiento: resumen() de Seguimiento (o null si no lo ve)
// cobros: cobrosRechazados() (o null mientras carga / sin permiso) · avisos: avisosMetricas() (o null)
export function tilesInicio({ agenda, asignadas = 0, seguimiento = null, cobros = null, avisos = null } = {}) {
  const a = agenda || { bloqueantes: 0, vencidas: 0, hoy: 0 };
  const tiles = [
    { key: "bloqueantes", icon: "🚨", value: a.bloqueantes, label: "Bloqueantes", sub: a.bloqueantes ? "no pueden esperar" : "todo tranquilo", tone: a.bloqueantes ? "red" : "neutral", target: "hoy" },
    { key: "vencidas", icon: "⏰", value: a.vencidas, label: "Vencidas", sub: a.vencidas ? "ya pasó la fecha" : "nada atrasado", tone: a.vencidas ? "red" : "neutral", target: "hoy" },
    { key: "hoy", icon: "📅", value: a.hoy, label: "Para hoy", sub: a.hoy ? "te toca hacerlas hoy" : "nada para hoy", tone: a.hoy ? "amber" : "neutral", target: "hoy" },
    { key: "asignadas", icon: "📌", value: asignadas, label: "Asignadas sin cerrar", sub: "tickets, tareas y devs", tone: "neutral", target: "pendientes" },
  ];
  if (seguimiento && seguimiento.total > 0) {
    const s = seguimiento;
    tiles.push({
      key: "seguimiento", icon: s.toca ? "📞" : "✅", value: s.toca, label: s.toca === 1 ? "Cliente para contactar" : "Clientes para contactar",
      sub: s.toca ? `${s.vencidos ? s.vencidos + " con el contacto atrasado · " : ""}${s.tocadosSemana} de ${s.total} ya contactados` : `Estás al día con tus ${s.total}`,
      tone: s.toca ? "amber" : "green", target: "seguimiento",
    });
  }
  if (cobros) {
    const total = cobros.items.reduce((n, i) => n + (i.currency === "USD" ? i.amount : 0), 0);
    tiles.push({
      key: "cobros", icon: cobros.count ? "⚠️" : "💳", value: cobros.count, label: cobros.count === 1 ? "Cobro rechazado" : "Cobros rechazados",
      sub: cobros.count ? `${nombres(cobros.items.map((i) => i.name))}${total ? " · " + usd0(total) : ""}` : "ninguno para recuperar",
      tone: cobros.count ? "red" : "green", target: "metrics_failed",
    });
  }
  if (avisos && avisos.bajas && avisos.bajas.count > 0) {
    const b = avisos.bajas;
    tiles.push({
      key: "bajas", icon: "📉", value: b.count, label: b.count === 1 ? "Baja programada" : "Bajas programadas",
      sub: `${nombres(b.items.map((i) => `${i.name} (${diaCorto(i.date)})`))}${b.mrr ? " · −" + usd0(b.mrr) + " de MRR" : ""}`, tone: "amber", target: "metrics_churn",
    });
  }
  if (avisos && avisos.precios && avisos.precios.length > 0) {
    tiles.push({ key: "precios", icon: "🏷️", value: avisos.precios.length, label: avisos.precios.length === 1 ? "Precio sin clasificar" : "Precios sin clasificar", sub: "tienen clientes pero no suman al MRR", tone: "amber", target: "metrics_plans" });
  }
  if (avisos && avisos.revisar && avisos.revisar.length > 0) {
    const r = avisos.revisar;
    tiles.push({ key: "precios_revisar", icon: "🏷️", value: r.length, label: r.length === 1 ? "Precio nuevo a revisar" : "Precios nuevos a revisar", sub: `ya suman al MRR como SaaS: ${nombres(r.map((x) => x.name))}. Confirmalos en Planes`, tone: "amber", target: "metrics_plans" });
  }
  return tiles;
}
