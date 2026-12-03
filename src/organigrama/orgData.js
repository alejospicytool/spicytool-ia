// Organigrama de Spicytool: los datos que se guardan en la tabla org_chart (supabase_organigrama.sql) y el dibujo los lee tal cual.
// Cada caja tiene posición y tamaño sobre un lienzo de 1200 × 580, color (verde = persona, naranja = dirección, vacante = puesto sin cubrir)
// y sus líneas de texto. Las flechas se definen como "de una caja a otra" (from → to) y el recorrido se calcula solo (orgLayout.js), así siguen
// pegadas a las cajas cuando se mueven; "dashed" marca apoyo parcial.
export const ORG_SEED = {
  title: "Organigrama Spicytool",
  subtitle: "Cada área, un dueño. Cada persona, un jefe.",
  width: 1200,
  height: 580,
  groups: [{ id: "comite", label: "Comité de socios", x: 20, y: 45, w: 1160, h: 150 }],
  nodes: [
    { id: "hernan", x: 50, y: 85, w: 270, h: 80, tone: "green", lines: [{ t: "Hernán Racciatti", b: true }, { t: "Co-founder" }, { t: "Comercial, clientes y cobros" }] },
    { id: "alejo", x: 465, y: 85, w: 270, h: 80, tone: "orange", lines: [{ t: "Alejo Dogliani", b: true }, { t: "CEO · Co-founder" }, { t: "Dirección, Producto y Growth" }] },
    { id: "nico", x: 880, y: 85, w: 270, h: 80, tone: "green", lines: [{ t: "Nicolás Eliceche", b: true }, { t: "Co-founder · COO" }, { t: "Operaciones y Onboarding" }] },
    { id: "ventas", x: 50, y: 230, w: 270, h: 150, tone: "green", align: "left", lines: [{ t: "• Ventas, partners y eventos" }, { t: "• Cobros a clientes" }, { t: "• Customer Success (ciclo completo)" }, { t: "• Revenue Ops (en parte)" }, { t: "• Planning y forecast" }] },
    { id: "santiago", x: 50, y: 430, w: 270, h: 80, tone: "green", lines: [{ t: "Santiago Calvo", b: true }, { t: "SDR · reuniones en Uruguay" }, { t: "y freemium" }] },
    { id: "joaquin", x: 335, y: 230, w: 125, h: 70, tone: "green", lines: [{ t: "Joaquín", b: true }, { t: "Product Owner" }] },
    { id: "jhona", x: 490, y: 230, w: 190, h: 70, tone: "green", lines: [{ t: "Jhona", b: true }, { t: "CTO" }] },
    { id: "marketing", x: 720, y: 230, w: 190, h: 70, tone: "vacant", lines: [{ t: "Marketing", b: true }, { t: "Vacante" }] },
    { id: "franco", x: 490, y: 380, w: 190, h: 70, tone: "green", lines: [{ t: "Franco", b: true }, { t: "Dev" }] },
    { id: "lucas", x: 830, y: 380, w: 230, h: 100, tone: "green", lines: [{ t: "Lucas", b: true }, { t: "Operaciones + dev" }, { t: "Jefe: Nicolás · apoyo a Jhona" }] },
  ],
  edges: [
    { id: "hernan-ventas", from: "hernan", to: "ventas" },
    { id: "ventas-santiago", from: "ventas", to: "santiago" },
    { id: "alejo-joaquin", from: "alejo", to: "joaquin" },
    { id: "alejo-jhona", from: "alejo", to: "jhona" },
    { id: "alejo-marketing", from: "alejo", to: "marketing" },
    { id: "jhona-franco", from: "jhona", to: "franco" },
    { id: "jhona-lucas", from: "jhona", to: "lucas", dashed: true },
    { id: "nico-lucas", from: "nico", to: "lucas" },
  ],
  legend: "Sin relleno: puesto vacante. Línea punteada: apoyo parcial.",
};

// Chequeo básico de lo que viene de la base: si falta algo, el dibujo no se rompe (se ignora lo que no se puede dibujar).
export function cleanOrg(raw) {
  const d = raw && typeof raw === "object" ? raw : {};
  const num = (v, def) => (Number.isFinite(+v) ? +v : def);
  const nodes = (Array.isArray(d.nodes) ? d.nodes : []).filter((n) => n && n.id).map((n) => ({
    id: String(n.id), x: num(n.x, 0), y: num(n.y, 0), w: num(n.w, 160), h: num(n.h, 70),
    tone: ["green", "orange", "vacant"].includes(n.tone) ? n.tone : "green", align: n.align === "left" ? "left" : "center",
    lines: (Array.isArray(n.lines) ? n.lines : []).filter((l) => l && l.t != null).map((l) => ({ t: String(l.t), b: !!l.b })),
  }));
  const ids = new Set(nodes.map((n) => n.id));
  const seen = new Set();
  const edges = (Array.isArray(d.edges) ? d.edges : []).filter((e) => e && ids.has(String(e.from)) && ids.has(String(e.to)) && String(e.from) !== String(e.to))
    .map((e) => ({ id: String(e.id || e.from + "-" + e.to), from: String(e.from), to: String(e.to), dashed: !!e.dashed }))
    .filter((e) => { const k = e.from + ">" + e.to; if (seen.has(k)) return false; seen.add(k); return true; });
  const groups = (Array.isArray(d.groups) ? d.groups : []).filter((g) => g && g.id).map((g) => ({ id: String(g.id), label: String(g.label || ""), x: num(g.x, 0), y: num(g.y, 0), w: num(g.w, 100), h: num(g.h, 100) }));
  return { title: String(d.title || "Organigrama"), subtitle: String(d.subtitle || ""), width: num(d.width, 1200), height: num(d.height, 580), groups, nodes, edges, legend: String(d.legend || "") };
}
