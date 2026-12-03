// Pestaña "Métricas" del CRM: cómo rinde el proceso de ventas en un período (reuniones, propuestas, cierres, conversión, tiempo de cierre,
// monto cerrado, motivos de pérdida) comparado contra el período anterior. La lógica está en crmMetrics.js.
import { useState } from "react";
import { fmtDate, money } from "./crmLogic.js";
import { PERIODS, SIN_FUENTE, compare, computeStats, groupStats, matchOrigin, originOptions, periodRange, previousRange, rangeDates, rangeLabel } from "./crmMetrics.js";

const Table = ({ head, rows }) => (
  <div className="crm-tbl-wrap"><table className="crm-tbl"><thead><tr>{head.map((h, i) => <th key={i}>{h}</th>)}</tr></thead><tbody>
    {rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j}>{c}</td>)}</tr>)}
  </tbody></table></div>
);

const pctTxt = (r) => (r.pct == null ? "–" : Math.round(r.pct * 100) + "%");
const signed = (n, f = (x) => String(x)) => (n > 0 ? "+" : n < 0 ? "−" : "") + f(Math.abs(n));
// Cuánto cambió contra el período anterior. lowerIsBetter: perdidos y días de cierre (bajar es mejorar).
function change(cur, prev, { fmt = (x) => String(x), lowerIsBetter = false } = {}) {
  const c = compare(cur, prev);
  if (!c) return { text: "Antes: –", delta: "", cls: "" };
  const text = "Antes: " + fmt(prev);
  if (c.dir === "same") return { text, delta: "Igual que antes", cls: "" };
  const good = lowerIsBetter ? c.dir === "down" : c.dir === "up";
  return { text, delta: signed(c.diff, fmt) + (c.pct == null ? "" : " (" + signed(Math.round(c.pct * 100)) + "%)"), cls: good ? "crm-pos" : "crm-neg" };
}

const LIST_OF = { agendadas: "agendada", realizadas: "realizada", propuestas: "propuesta", ganados: "ganado", nuevos: "nuevos", mrr: "ganado", dias: "ganado", perdidos: "perdido" };

export function MetricsView({ crm, view, setView, open }) {
  const c = crm.S.config, today = crm.today;
  const [detail, setDetail] = useState("");
  const kind = view.mperiod || "mes";
  const range = periodRange(kind, today, { from: view.mfrom || "", to: view.mto || "" });
  const seller = view.mseller || "", origin = view.morigin || "";
  const origins = originOptions(c, crm.S.deals);

  const controls = (
    <>
      <div className="crm-flags" role="group" aria-label="Período">
        {PERIODS.map((p) => <button key={p[0]} className="crm-flag" aria-pressed={kind === p[0]} onClick={() => { setView({ mperiod: p[0] }); setDetail(""); }}>{p[1]}</button>)}
      </div>
      <div className="crm-mrange">
        {kind === "rango" && <>
          <label>Desde<input className="spicy-input" type="date" value={view.mfrom || ""} max={view.mto || undefined} onChange={(e) => setView({ mfrom: e.target.value })} /></label>
          <label>Hasta<input className="spicy-input" type="date" value={view.mto || ""} min={view.mfrom || undefined} onChange={(e) => setView({ mto: e.target.value })} /></label>
        </>}
        <select className="spicy-select" aria-label="Vendedor" value={seller} onChange={(e) => setView({ mseller: e.target.value })}><option value="">Todos los vendedores</option>{crm.sellersOrdered().map((x) => <option key={x}>{x}</option>)}</select>
        <select className="spicy-select" aria-label="Fuente del lead" value={origin} onChange={(e) => setView({ morigin: e.target.value })}><option value="">Todas las fuentes</option>{origins.map((x) => <option key={x}>{x}</option>)}<option value={SIN_FUENTE}>Sin fuente cargada</option></select>
      </div>
    </>
  );
  if (!range) return <>{controls}<section className="crm-panel"><p className="crm-note" style={{ margin: 0 }}>Elegí las dos fechas (desde y hasta) para ver el rango. “Desde” no puede ser posterior a “hasta”.</p></section></>;

  const prev = previousRange(range, today);
  const deals = crm.S.deals.filter((d) => (!seller || d.vendedor === seller) && matchOrigin(d, origin));
  const cur = computeStats(deals, c.stages, range), prv = computeStats(deals, c.stages, prev);
  const k = cur.counts, p = prv.counts;
  const days = (n) => (n == null ? "–" : n + (n === 1 ? " día" : " días"));

  const cards = [
    ["agendadas", "Reuniones agendadas", String(k.agendadas), change(k.agendadas, p.agendadas), k.noShow ? k.noShow + " no show" : ""],
    ["realizadas", "Reuniones realizadas", String(k.realizadas), change(k.realizadas, p.realizadas), ""],
    ["propuestas", "Propuestas enviadas", String(k.propuestas), change(k.propuestas, p.propuestas), ""],
    ["ganados", "Cierres ganados", String(k.ganados), change(k.ganados, p.ganados), ""],
    ["nuevos", "Negocios nuevos", String(k.nuevos), change(k.nuevos, p.nuevos), ""],
    ["mrr", "Monto cerrado (MRR)", money(cur.mrrWon), change(cur.mrrWon, prv.mrrWon, { fmt: money }), k.ganados ? "Promedio " + money(cur.mrrWon / k.ganados) + " por cierre" : ""],
    ["dias", "Tiempo promedio de cierre", days(cur.avgCloseDays), change(cur.avgCloseDays, prv.avgCloseDays, { fmt: days, lowerIsBetter: true }), cur.closeSample ? "Sobre " + cur.closeSample + (cur.closeSample === 1 ? " cierre" : " cierres") : ""],
    ["perdidos", "Cierres perdidos", String(k.perdidos), change(k.perdidos, p.perdidos, { lowerIsBetter: true }), ""],
  ];
  const list = detail ? cur.lists[LIST_OF[detail]] || [] : [];
  const detailTitle = detail ? cards.find((x) => x[0] === detail)[1] : "";

  const convRows = [["agReal", "Reunión agendada → realizada"], ["realProp", "Reunión realizada → propuesta"], ["propCierre", "Propuesta → cierre"], ["realCierre", "Reunión realizada → cierre"]].map(([key, label]) => {
    const a = cur.conv[key], b = prv.conv[key];
    const pp = a.pct != null && b.pct != null ? Math.round(a.pct * 100) - Math.round(b.pct * 100) : null;
    return [label, <strong key="v">{pctTxt(a)}</strong>, a.base ? a.ok + " de " + a.base : "Sin datos", pctTxt(b), pp == null ? "–" : <span key="d" className={pp === 0 ? "" : pp > 0 ? "crm-pos" : "crm-neg"}>{pp === 0 ? "Igual" : signed(pp) + " pp"}</span>];
  });
  const lostPrev = Object.fromEntries(prv.lost.map((x) => [x.motivo, x.deals]));
  const groupRow = (r) => [r.key, r.counts.nuevos, r.counts.realizadas, r.counts.propuestas, r.counts.ganados, money(r.mrrWon), pctTxt(r.conv.realCierre)];
  const GROUP_HEAD = ["", "Nuevos", "Reuniones", "Propuestas", "Cierres", "MRR cerrado", "Reunión → cierre"];
  const byOrigin = groupStats(deals, c.stages, range, (d) => d.origen, "Sin fuente cargada");
  const bySeller = groupStats(deals, c.stages, range, (d) => d.vendedor, "Sin vendedor");

  return (
    <>
      {controls}
      <p className="crm-note" style={{ margin: "0 0 12px" }}><strong style={{ color: "#111" }}>{rangeLabel(range)}</strong> ({rangeDates(range)}). Se compara con {rangeDates(prev)}{prev.partial ? " (el mismo tramo del período anterior)" : " (el período anterior)"}. Tocá un número para ver qué negocios son.</p>
      <div className="crm-kpis">
        {cards.map(([key, label, value, ch, extra]) => (
          <button key={key} type="button" className="crm-kpi crm-kpi-btn" aria-pressed={detail === key} onClick={() => setDetail(detail === key ? "" : key)}>
            <p>{label}</p><strong>{value}</strong>
            <span>{ch.text}{extra ? " · " + extra : ""}</span>
            {ch.delta && <span className={ch.cls}>{ch.delta}</span>}
          </button>
        ))}
      </div>
      {detail && (
        <section className="crm-panel"><h2>{detailTitle}: {list.length === 1 ? "1 negocio" : list.length + " negocios"}</h2>
          {list.length ? <Table head={["Empresa", "Vendedor", "Fuente", "Fecha", "MRR"].concat(detail === "perdidos" ? ["Motivo"] : [])}
            rows={list.map((x) => [<button key="e" className="crm-lnk" onClick={() => open.deal(x.id)}>{x.empresa}</button>, x.vendedor || "–", x.origen || "–", fmtDate(x.at), money(x.mrr)].concat(detail === "perdidos" ? [x.motivo || "Sin motivo cargado"] : []))} />
            : <p className="crm-note" style={{ margin: 0 }}>Ninguno en este período.</p>}
        </section>
      )}
      <section className="crm-panel"><h2>Conversión entre etapas</h2>
        <p className="crm-note">De los negocios que llegaron a la primera etapa durante el período, cuántos ya llegaron a la siguiente. Los del período todavía pueden avanzar, así que el porcentaje del período en curso suele subir con los días.</p>
        <Table head={["Paso", "Período", "Negocios", "Período anterior", "Cambio"]} rows={convRows} />
      </section>
      <section className="crm-panel"><h2>Por qué perdemos</h2>
        {cur.lost.length ? <Table head={["Motivo", "Negocios", "MRR perdido", "", "", "Período anterior"]} rows={cur.lost.map((x) => [x.motivo, x.deals, money(x.mrr), <div key="b" className="crm-bar" title={x.pct + "%"}><span style={{ width: x.pct + "%" }} /></div>, x.pct + "%", lostPrev[x.motivo] || 0])} />
          : <p className="crm-note" style={{ margin: 0 }}>No hubo negocios perdidos en este período.</p>}
      </section>
      <div className="crm-grid2">
        <section className="crm-panel"><h2>Por fuente del lead</h2><Table head={["Fuente"].concat(GROUP_HEAD.slice(1))} rows={byOrigin.length ? byOrigin.map(groupRow) : [["Sin actividad en el período", "", "", "", "", "", ""]]} /></section>
        <section className="crm-panel"><h2>Por vendedor</h2><Table head={["Vendedor"].concat(GROUP_HEAD.slice(1))} rows={bySeller.length ? bySeller.map(groupRow) : [["Sin actividad en el período", "", "", "", "", "", ""]]} /></section>
      </div>
      <p className="crm-note">Cómo se cuenta: cada número es la cantidad de negocios que entraron a esa etapa dentro del período, con la fecha que el CRM guarda solo cuando se mueve la tarjeta. Si un negocio hoy está más adelante, cuenta también como que pasó por las etapas anteriores (así entran los negocios que se cargaron en una etapa avanzada o antes de existir “Reunión realizada”). El recorrido se registra desde el 10 de noviembre de 2026.</p>
    </>
  );
}
