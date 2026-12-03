// Lógica pura del organigrama (sin React): recorrido de las flechas, tamaño del lienzo y las operaciones de edición.
// Todas las operaciones de edición devuelven un organigrama nuevo (no modifican el que reciben), así se puede deshacer.
export const GRID = 5;
const snap = (v) => Math.round(v / GRID) * GRID;
const MIN_W = 60, MIN_H = 36;

// ── Tamaño del lienzo: crece si se agregan cajas más allá del borde ──
export function canvasSize(org) {
  const items = [...org.nodes, ...org.groups];
  const right = Math.max(0, ...items.map((i) => i.x + i.w)), bottom = Math.max(0, ...items.map((i) => i.y + i.h));
  return { width: Math.max(org.width || 1200, right + 20), height: Math.max(org.height || 580, bottom + 60) };
}

// ── Recorrido de las flechas ──
// Hacia abajo: sale por el borde de abajo y entra por el de arriba (con un quiebre al medio). Si varias salen o llegan por el mismo borde se reparten
// a lo largo de ese borde para que no se tapen. Hacia el costado: sale y entra por los lados.
export function routeEdges(org) {
  const byId = Object.fromEntries(org.nodes.map((n) => [n.id, n]));
  const list = org.edges.map((e) => {
    const a = byId[e.from], b = byId[e.to];
    if (!a || !b) return null;
    const kind = b.y >= a.y + a.h + 8 ? "down" : b.y + b.h <= a.y - 8 ? "up" : (b.x + b.w / 2 >= a.x + a.w / 2 ? "right" : "left");
    return { e, a, b, kind };
  }).filter(Boolean);
  const frac = new Map(); // `${id}|s` o `${id}|t` → fracción a lo largo del borde
  const spread = (keyOf, sortBy, side) => {
    const groups = {};
    for (const r of list) { if (r.kind === "down" || r.kind === "up") (groups[keyOf(r)] = groups[keyOf(r)] || []).push(r); }
    for (const g of Object.values(groups)) { g.sort((x, y) => sortBy(x) - sortBy(y)); g.forEach((r, i) => frac.set(r.e.id + side, (i + 1) / (g.length + 1))); }
  };
  spread((r) => r.kind + ">" + r.a.id, (r) => r.b.x + r.b.w / 2, "|s");
  spread((r) => r.kind + "<" + r.b.id, (r) => r.a.x + r.a.w / 2, "|t");
  return list.map(({ e, a, b, kind }) => {
    let pts;
    if (kind === "down" || kind === "up") {
      const fs = frac.get(e.id + "|s") ?? 0.5, ft = frac.get(e.id + "|t") ?? 0.5;
      const sx = a.x + a.w * fs, tx = b.x + b.w * ft;
      const sy = kind === "down" ? a.y + a.h : a.y, ty = kind === "down" ? b.y : b.y + b.h;
      const mid = (sy + ty) / 2;
      pts = Math.abs(sx - tx) < 6 ? [[tx, sy], [tx, ty]] : [[sx, sy], [sx, mid], [tx, mid], [tx, ty]];
    } else {
      const right = kind === "right";
      const sx = right ? a.x + a.w : a.x, tx = right ? b.x : b.x + b.w, sy = a.y + a.h / 2, ty = b.y + b.h / 2, mid = (sx + tx) / 2;
      pts = Math.abs(sy - ty) < 6 ? [[sx, ty], [tx, ty]] : [[sx, sy], [mid, sy], [mid, ty], [tx, ty]];
    }
    return { id: e.id, from: e.from, to: e.to, dashed: e.dashed, points: pts };
  });
}

// ── Edición ──
const stamp = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
export const newId = (prefix) => prefix + stamp();

export function addNode(org) {
  const { height } = canvasSize(org);
  const bottom = Math.max(0, ...org.nodes.map((n) => n.y + n.h), ...org.groups.map((g) => g.y + g.h));
  const n = { id: newId("n"), x: 40, y: snap(Math.min(bottom + 30, height)), w: 190, h: 70, tone: "green", align: "center", lines: [{ t: "Nombre", b: true }, { t: "Cargo" }] };
  return { org: { ...org, nodes: [...org.nodes, n] }, id: n.id };
}
export function addGroup(org) {
  const g = { id: newId("g"), label: "Nuevo marco", x: 20, y: 60, w: 400, h: 140 };
  return { org: { ...org, groups: [...org.groups, g] }, id: g.id };
}
export const updateNode = (org, id, patch) => ({ ...org, nodes: org.nodes.map((n) => (n.id === id ? { ...n, ...patch } : n)) });
export const updateGroup = (org, id, patch) => ({ ...org, groups: org.groups.map((g) => (g.id === id ? { ...g, ...patch } : g)) });

// Texto de una caja: una línea por renglón; la primera puede ir en negrita (el nombre).
export const nodeText = (n) => n.lines.map((l) => l.t).join("\n");
export const nodeBoldFirst = (n) => !!(n.lines[0] && n.lines[0].b);
export const setNodeText = (org, id, text, boldFirst) => updateNode(org, id, { lines: String(text).split("\n").map((t, i) => ({ t, b: !!boldFirst && i === 0 })) });

export function removeNode(org, id) {
  return { ...org, nodes: org.nodes.filter((n) => n.id !== id), edges: org.edges.filter((e) => e.from !== id && e.to !== id) };
}
export const removeGroup = (org, id) => ({ ...org, groups: org.groups.filter((g) => g.id !== id) });

// Mover: con `carry` (ids de cajas) mueve también esas cajas la misma distancia (al arrastrar un marco lleva lo que tiene adentro).
export function moveItem(org, kind, id, x, y, carry = []) {
  const list = kind === "group" ? org.groups : org.nodes;
  const it = list.find((i) => i.id === id);
  if (!it) return org;
  const nx = Math.max(0, snap(x)), ny = Math.max(0, snap(y)), dx = nx - it.x, dy = ny - it.y;
  const move = (i) => ({ ...i, x: Math.max(0, i.x + dx), y: Math.max(0, i.y + dy) });
  if (kind === "group") return { ...org, groups: org.groups.map((g) => (g.id === id ? { ...g, x: nx, y: ny } : g)), nodes: org.nodes.map((n) => (carry.includes(n.id) ? move(n) : n)) };
  return { ...org, nodes: org.nodes.map((n) => (n.id === id ? { ...n, x: nx, y: ny } : n)) };
}
export function resizeItem(org, kind, id, w, h) {
  const nw = Math.max(MIN_W, snap(w)), nh = Math.max(MIN_H, snap(h));
  return kind === "group" ? updateGroup(org, id, { w: nw, h: nh }) : updateNode(org, id, { w: nw, h: nh });
}
// Cajas cuyo centro está adentro de un marco (las que lo acompañan al moverlo).
export const nodesInside = (org, g) => org.nodes.filter((n) => n.x + n.w / 2 >= g.x && n.x + n.w / 2 <= g.x + g.w && n.y + n.h / 2 >= g.y && n.y + n.h / 2 <= g.y + g.h).map((n) => n.id);

export function addEdge(org, from, to, dashed = false) {
  if (!from || !to || from === to || org.edges.some((e) => e.from === from && e.to === to)) return org;
  return { ...org, edges: [...org.edges, { id: from + "-" + to, from, to, dashed: !!dashed }] };
}
export const removeEdge = (org, id) => ({ ...org, edges: org.edges.filter((e) => e.id !== id) });
export const toggleEdgeDashed = (org, id) => ({ ...org, edges: org.edges.map((e) => (e.id === id ? { ...e, dashed: !e.dashed } : e)) });

// Lo que se guarda: sin renglones vacíos ni cajas sin texto, y con el tamaño del lienzo ya calculado.
export function prepareSave(org) {
  const nodes = org.nodes.map((n) => ({ ...n, lines: n.lines.map((l) => ({ ...l, t: l.t.trim() })).filter((l) => l.t !== "") }));
  const { width, height } = canvasSize(org);
  return { title: org.title.trim() || "Organigrama", subtitle: org.subtitle.trim(), legend: org.legend.trim(), width, height, groups: org.groups, nodes, edges: org.edges };
}
