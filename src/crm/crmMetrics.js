// Métricas de ventas del CRM por período (sin React ni Supabase, para poder probarlas con vitest).
// Se calculan con el recorrido de cada deal (`trail`: etapa + fecha en que entró), que el CRM guarda solo cada vez que se mueve una tarjeta.
// Regla del embudo: un deal "llegó" a una etapa si hoy está en ella o en una posterior. La fecha es la más antigua en que entró a esa etapa o a una posterior.
// Así los deals cargados antes de que existiera una etapa (o que saltaron etapas) igual cuentan, con la fecha en que se tiene registro.
import { addDaysISO } from "../timeTracking.js";
import { addMonths, daysBetween, MES } from "./crmLogic.js";

export const PERIODS = [["semana", "Esta semana"], ["mes", "Este mes"], ["trimestre", "Este trimestre"], ["cuatrimestre", "Este cuatrimestre"], ["anio", "Este año"], ["rango", "Rango de fechas"]];
// Etapas del embudo que se miden. Ganado y perdido se reconocen por el tipo de etapa (kind), no por el id.
export const STAGE_IDS = { agendada: "demo_ag", realizada: "demo_re", propuesta: "prop", negociacion: "nego" };

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const pad = (n) => String(n).padStart(2, "0");
const lastDayOf = (ym) => addDaysISO(addMonths(ym, 1) + "-01", -1);
const MES_LARGO = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];

// Rango de fechas (ISO, ambos incluidos) de un acceso rápido. `custom` = { from, to } para "rango". null si el rango propio no es válido.
export function periodRange(kind, today, custom = {}) {
  const y = +today.slice(0, 4), m = +today.slice(5, 7);
  if (kind === "semana") {
    const dow = new Date(today + "T12:00:00Z").getUTCDay();
    const from = addDaysISO(today, -((dow + 6) % 7));
    return { kind, from, to: addDaysISO(from, 6) };
  }
  if (kind === "mes") return { kind, from: today.slice(0, 7) + "-01", to: lastDayOf(today.slice(0, 7)) };
  if (kind === "trimestre" || kind === "cuatrimestre") {
    const n = kind === "trimestre" ? 3 : 4, sm = Math.floor((m - 1) / n) * n + 1, start = y + "-" + pad(sm);
    return { kind, from: start + "-01", to: lastDayOf(addMonths(start, n - 1)) };
  }
  if (kind === "anio") return { kind, from: y + "-01-01", to: y + "-12-31" };
  if (kind === "rango") {
    const { from, to } = custom || {};
    if (!DAY_RE.test(from || "") || !DAY_RE.test(to || "") || from > to) return null;
    return { kind, from, to };
  }
  return null;
}

// El período inmediatamente anterior. Si el actual todavía no terminó se compara contra el mismo tramo del anterior
// (a los 3 días del mes, contra los primeros 3 días del mes pasado): si no, siempre "perderíamos".
export function previousRange(range, today) {
  let from, to;
  if (range.kind === "semana") { from = addDaysISO(range.from, -7); to = addDaysISO(from, 6); }
  else if (range.kind === "mes") { const ym = addMonths(range.from.slice(0, 7), -1); from = ym + "-01"; to = lastDayOf(ym); }
  else if (range.kind === "trimestre" || range.kind === "cuatrimestre") { const n = range.kind === "trimestre" ? 3 : 4, ym = addMonths(range.from.slice(0, 7), -n); from = ym + "-01"; to = lastDayOf(addMonths(ym, n - 1)); }
  else if (range.kind === "anio") { const y = +range.from.slice(0, 4) - 1; from = y + "-01-01"; to = y + "-12-31"; }
  else { const len = daysBetween(range.from, range.to) + 1; to = addDaysISO(range.from, -1); from = addDaysISO(to, -(len - 1)); }
  let partial = false;
  if (today >= range.from && today < range.to) {
    const cut = addDaysISO(from, daysBetween(range.from, today));
    if (cut < to) { to = cut; partial = true; }
  }
  return { kind: range.kind, from, to, partial };
}

const fmtFull = (iso) => { const p = iso.split("-"); return +p[2] + " " + MES[+p[1] - 1] + " " + p[0]; };
const fmtShort = (iso) => { const p = iso.split("-"); return +p[2] + " " + MES[+p[1] - 1]; };
export function rangeLabel(r) {
  if (!r) return "";
  const m1 = +r.from.slice(5, 7), m2 = +r.to.slice(5, 7), y = r.from.slice(0, 4);
  if (r.kind === "semana") return "Semana del " + fmtShort(r.from) + " al " + fmtShort(r.to);
  if (r.kind === "mes") return MES_LARGO[m1 - 1][0].toUpperCase() + MES_LARGO[m1 - 1].slice(1) + " " + y;
  if (r.kind === "trimestre") return "Trimestre " + MES[m1 - 1] + "–" + MES[m2 - 1] + " " + y;
  if (r.kind === "cuatrimestre") return "Cuatrimestre " + MES[m1 - 1] + "–" + MES[m2 - 1] + " " + y;
  if (r.kind === "anio") return "Año " + y;
  return fmtFull(r.from) + " al " + fmtFull(r.to);
}
export const rangeDates = (r) => (r ? (r.from === r.to ? fmtFull(r.from) : fmtShort(r.from) + " al " + fmtShort(r.to) + (r.from.slice(0, 4) === r.to.slice(0, 4) ? " " + r.to.slice(0, 4) : "")) : "");
export const inRange = (iso, r) => !!r && !!iso && iso >= r.from && iso <= r.to;

// ── recorrido de un deal ──
const kindOf = (stages, id) => (stages.find((s) => s.id === id) || {}).kind;
function funnelIndex(stages) {
  const idx = {};
  let n = 0;
  stages.forEach((s) => { if (s.kind === "open") idx[s.id] = n++; });
  stages.forEach((s) => { if (s.kind === "won") idx[s.id] = n; });
  return idx;
}
const minIso = (list) => list.reduce((a, b) => (a && a <= b ? a : b), "");

// Cuándo llegó el deal a cada etapa. { reached: { idEtapa: fecha }, startedAt, wonAt, lostAt, noShowAt }
export function dealTimeline(d, stages) {
  const idx = funnelIndex(stages);
  const entries = (d.trail || []).filter((x) => x && x.s && DAY_RE.test(x.at || "")).map((x) => ({ s: x.s, at: x.at }));
  const cur = d.stage, curKind = kindOf(stages, cur);
  if (cur && !entries.some((e) => e.s === cur)) { const at = d.stageSince || d.cerradoEn; if (DAY_RE.test(at || "")) entries.push({ s: cur, at }); }
  const reached = {};
  stages.forEach((s) => {
    if (idx[s.id] == null) return;
    const at = minIso(entries.filter((e) => idx[e.s] != null && idx[e.s] >= idx[s.id]).map((e) => e.at));
    if (at) reached[s.id] = at;
  });
  if (curKind !== "won") stages.forEach((s) => { if (s.kind === "won") delete reached[s.id]; }); // si hoy no está ganado, no cuenta como cierre
  const lastOf = (kind) => entries.filter((e) => kindOf(stages, e.s) === kind).map((e) => e.at).sort().pop() || "";
  const closedFallback = DAY_RE.test(d.cerradoEn || "") ? d.cerradoEn : (DAY_RE.test(d.stageSince || "") ? d.stageSince : "");
  return {
    reached,
    startedAt: minIso(entries.map((e) => e.at)) || "",
    wonAt: curKind === "won" ? (lastOf("won") || closedFallback) : "",
    lostAt: curKind === "lost" ? (lastOf("lost") || closedFallback) : "",
    noShowAt: minIso(entries.filter((e) => kindOf(stages, e.s) === "hold").map((e) => e.at)),
  };
}

const ratio = (base, ok) => ({ base, ok, pct: base ? ok / base : null });

// Todo lo que muestra el panel para un conjunto de deals y un rango. `lists` guarda los deals de cada número (para ver cuáles son).
export function computeStats(deals, stages, range, ids = STAGE_IDS) {
  const tls = deals.map((d) => ({ d, t: dealTimeline(d, stages) }));
  const ev = { nuevos: [], agendada: [], realizada: [], propuesta: [], ganado: [], perdido: [], noshow: [] };
  const push = (k, x, at) => { if (inRange(at, range)) ev[k].push({ ...x, at }); };
  tls.forEach((x) => {
    push("nuevos", x, x.t.startedAt);
    push("agendada", x, x.t.reached[ids.agendada]);
    push("realizada", x, x.t.reached[ids.realizada]);
    push("propuesta", x, x.t.reached[ids.propuesta]);
    push("ganado", x, x.t.wonAt);
    push("perdido", x, x.t.lostAt);
    push("noshow", x, x.t.noShowAt);
  });
  // Conversión por cohorte: de los deals que llegaron a la etapa A en el período, cuántos ya llegaron a B (puede seguir subiendo: todavía están avanzando)
  const conv = (k, ok) => ratio(ev[k].length, ev[k].filter((x) => ok(x.t)).length);
  const mrr = (list) => list.reduce((s, x) => s + (+x.d.mrr || 0), 0);
  const days = ev.ganado.filter((x) => x.t.startedAt).map((x) => Math.max(0, daysBetween(x.t.startedAt, x.at)));
  const g = {};
  ev.perdido.forEach((x) => { const k = (x.d.motivo || "").trim() || "Sin motivo cargado"; (g[k] = g[k] || []).push(x); });
  const lost = Object.keys(g).map((k) => ({ motivo: k, deals: g[k].length, mrr: mrr(g[k]), pct: ev.perdido.length ? Math.round(g[k].length * 100 / ev.perdido.length) : 0 })).sort((a, b) => b.deals - a.deals || a.motivo.localeCompare(b.motivo));
  const lists = {};
  Object.keys(ev).forEach((k) => { lists[k] = ev[k].map((x) => ({ id: x.d.id, empresa: x.d.empresa, vendedor: x.d.vendedor || "", origen: x.d.origen || "", mrr: +x.d.mrr || 0, at: x.at, motivo: x.d.motivo || "" })).sort((a, b) => b.at.localeCompare(a.at)); });
  return {
    counts: { nuevos: ev.nuevos.length, agendadas: ev.agendada.length, realizadas: ev.realizada.length, propuestas: ev.propuesta.length, ganados: ev.ganado.length, perdidos: ev.perdido.length, noShow: ev.noshow.length },
    mrrWon: mrr(ev.ganado),
    avgCloseDays: days.length ? Math.round(days.reduce((a, b) => a + b, 0) / days.length) : null,
    closeSample: days.length,
    conv: {
      agReal: conv("agendada", (t) => !!t.reached[ids.realizada]),
      realProp: conv("realizada", (t) => !!t.reached[ids.propuesta]),
      propCierre: conv("propuesta", (t) => !!t.wonAt),
      realCierre: conv("realizada", (t) => !!t.wonAt),
    },
    lost, lists,
  };
}

// Variación contra el período anterior. dir: "up" | "down" | "same"; pct null si antes era 0.
export function compare(cur, prev) {
  if (cur == null || prev == null) return null;
  const diff = cur - prev;
  return { diff, pct: prev ? diff / prev : null, dir: diff > 0 ? "up" : diff < 0 ? "down" : "same" };
}

export const SIN_FUENTE = "__sin";
export const matchOrigin = (d, origin) => !origin || (origin === SIN_FUENTE ? !d.origen : d.origen === origin);

// Cuándo entró el deal a la etapa en la que está hoy (para filtrar el tablero por período).
export function enteredStageAt(d) {
  const last = (d.trail || []).filter((x) => x && x.s === d.stage && DAY_RE.test(x.at || "")).map((x) => x.at).sort().pop();
  const at = last || d.stageSince || d.cerradoEn || "";
  return DAY_RE.test(at) ? at : "";
}

// Una fila por valor (fuente, vendedor): los mismos números del período para cada grupo.
export function groupStats(deals, stages, range, keyFn, emptyLabel) {
  const g = {};
  deals.forEach((d) => { const k = (keyFn(d) || "").trim() || emptyLabel; (g[k] = g[k] || []).push(d); });
  return Object.keys(g).map((k) => { const s = computeStats(g[k], stages, range); return { key: k, ...s }; })
    .filter((r) => r.counts.nuevos + r.counts.realizadas + r.counts.propuestas + r.counts.ganados + r.counts.perdidos > 0)
    .sort((a, b) => b.counts.ganados - a.counts.ganados || b.counts.realizadas - a.counts.realizadas || a.key.localeCompare(b.key));
}

// Fuentes para el filtro: las de la configuración más las que aparezcan en algún deal (por si se borró una de la lista).
export function originOptions(config, deals) {
  const out = [];
  [...((config && config.sources) || []), ...deals.map((d) => d.origen)].forEach((o) => { const v = String(o || "").trim(); if (v && !out.includes(v)) out.push(v); });
  return out;
}

// ── evolución: una fila por semana / mes / trimestre / cuatrimestre ──
export const SERIES_UNITS = [["semana", "Semana", 12], ["mes", "Mes", 12], ["trimestre", "Trimestre", 4], ["cuatrimestre", "Cuatrimestre", 3]];
// Etiqueta corta de cada barra / fila.
export function bucketLabel(r) {
  const m1 = +r.from.slice(5, 7), m2 = +r.to.slice(5, 7), y2 = r.from.slice(2, 4);
  if (r.kind === "semana") return fmtShort(r.from);
  if (r.kind === "mes") return MES[m1 - 1] + " " + y2;
  if (r.kind === "trimestre") return "T" + (Math.floor((m1 - 1) / 3) + 1) + " " + r.from.slice(0, 4);
  return MES[m1 - 1] + "–" + MES[m2 - 1] + " " + y2;
}
// Los últimos `count` períodos de esa unidad, el actual al final.
export function bucketRanges(unit, today, count) {
  const out = [];
  let r = periodRange(unit, today);
  if (!r) return out;
  for (let i = 0; i < count; i++) { out.unshift({ kind: unit, from: r.from, to: r.to }); r = previousRange({ kind: unit, from: r.from, to: r.to }, "9999-12-31"); }
  return out;
}
// Fecha más antigua con actividad registrada (para no mostrar meses y semanas vacíos de antes del primer dato).
export function firstActivity(deals, stages) {
  return deals.map((d) => dealTimeline(d, stages).startedAt).filter(Boolean).sort()[0] || "";
}
// Serie de la evolución. Se saltean los períodos anteriores al primer registro; el actual se marca `current` (todavía no terminó).
export function timeSeries(deals, stages, unit, today) {
  const u = SERIES_UNITS.find((x) => x[0] === unit) || SERIES_UNITS[0];
  const first = firstActivity(deals, stages);
  const ranges = bucketRanges(u[0], today, u[2]).filter((r) => !first || r.to >= first);
  return ranges.map((r) => {
    const st = computeStats(deals, stages, r);
    return { range: r, label: bucketLabel(r), current: today >= r.from && today <= r.to, counts: st.counts, mrrWon: st.mrrWon, conv: st.conv, avgCloseDays: st.avgCloseDays };
  });
}
