// Dibuja el organigrama como un solo SVG (se agranda y achica con el ancho de la pantalla). En modo edición deja seleccionar, arrastrar y
// cambiar de tamaño cajas y marcos; los datos y los cambios los maneja OrganigramaView (acá solo se dibuja y se avisa qué se tocó).
import { routeEdges, canvasSize } from "./orgLayout.js";

const TONES = {
  green: { fill: "#7ED48B", stroke: "#4FB35F", text: "#10331A" },
  orange: { fill: "#F2994A", stroke: "#D97A1F", text: "#3A1D00" },
  vacant: { fill: "#FFFFFF", stroke: "#111111", text: "#111111" },
};
const LINE_H = 19;
const SEL = "#2563EB";

export default function OrgChart({ org, edit = false, selected = null, onDown, onResizeDown, onBlankDown, svgRef }) {
  const { width, height } = canvasSize(org);
  const isSel = (kind, id) => edit && selected && selected.kind === kind && selected.id === id;
  const down = (kind, id) => (edit && onDown ? (e) => onDown(e, kind, id) : undefined);
  const handle = (kind, it) => isSel(kind, it.id) && (
    <rect x={it.x + it.w - 7} y={it.y + it.h - 7} width="14" height="14" rx="3" fill="#fff" stroke={SEL} strokeWidth="2" style={{ cursor: "nwse-resize", touchAction: "none" }} onPointerDown={(e) => onResizeDown && onResizeDown(e, kind, it.id)} />
  );
  return (
    <svg ref={svgRef} onPointerDown={edit && onBlankDown ? (e) => { if (e.target === e.currentTarget) onBlankDown(e); } : undefined} viewBox={`0 0 ${width} ${height}`} width="100%" role="img" aria-label={org.title} style={{ display: "block", minWidth: 760, fontFamily: "inherit", userSelect: "none", touchAction: edit ? "none" : "auto" }}>
      <defs>
        <marker id="org-flecha" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#222" /></marker>
      </defs>
      {org.groups.map((g) => (
        <g key={g.id}>
          <rect x={g.x} y={g.y} width={g.w} height={g.h} rx="14" fill="#FAFAFA" stroke={isSel("group", g.id) ? SEL : "#E3E3E3"} strokeWidth={isSel("group", g.id) ? 2 : 1} style={edit ? { cursor: "move" } : undefined} onPointerDown={down("group", g.id)} />
          <text x={g.x + 14} y={g.y - 10} fontSize="14" fill="#888" style={{ pointerEvents: "none" }}>{g.label}</text>
          {handle("group", g)}
        </g>
      ))}
      {routeEdges(org).map((e) => (
        <polyline key={e.id} points={e.points.map((p) => p.join(",")).join(" ")} fill="none" stroke="#222" strokeWidth="1.6" strokeDasharray={e.dashed ? "6 5" : undefined} markerEnd="url(#org-flecha)" strokeLinejoin="round" style={{ pointerEvents: "none" }} />
      ))}
      {org.nodes.map((n) => {
        const t = TONES[n.tone];
        const total = n.lines.length * LINE_H;
        const y0 = n.y + (n.h - total) / 2 + LINE_H * 0.72;
        const left = n.align === "left";
        return (
          <g key={n.id}>
            <rect x={n.x} y={n.y} width={n.w} height={n.h} rx="8" fill={t.fill} stroke={isSel("node", n.id) ? SEL : t.stroke} strokeWidth={isSel("node", n.id) ? 3 : n.tone === "vacant" ? 2 : 1} style={edit ? { cursor: "move" } : undefined} onPointerDown={down("node", n.id)} />
            {n.lines.map((l, i) => (
              <text key={i} x={left ? n.x + 16 : n.x + n.w / 2} y={y0 + i * LINE_H} textAnchor={left ? "start" : "middle"} fontSize="13.5" fontWeight={l.b ? 700 : 400} fill={t.text} style={{ pointerEvents: "none" }}>{l.t}</text>
            ))}
            {handle("node", n)}
          </g>
        );
      })}
    </svg>
  );
}
