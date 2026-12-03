// Dibuja el organigrama como un solo SVG (se agranda y achica con el ancho de la pantalla). Solo muestra: los datos vienen de orgData.js / la tabla org_chart.
const TONES = {
  green: { fill: "#7ED48B", stroke: "#4FB35F", text: "#10331A" },
  orange: { fill: "#F2994A", stroke: "#D97A1F", text: "#3A1D00" },
  vacant: { fill: "#FFFFFF", stroke: "#111111", text: "#111111" },
};
const LINE_H = 19;

export default function OrgChart({ org }) {
  return (
    <svg viewBox={`0 0 ${org.width} ${org.height}`} width="100%" role="img" aria-label={org.title} style={{ display: "block", minWidth: 760, fontFamily: "inherit" }}>
      <defs>
        <marker id="org-flecha" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#222" /></marker>
      </defs>
      {org.groups.map((g) => (
        <g key={g.id}>
          <rect x={g.x} y={g.y} width={g.w} height={g.h} rx="14" fill="#FAFAFA" stroke="#E3E3E3" />
          <text x={g.x + 14} y={g.y - 10} fontSize="14" fill="#888">{g.label}</text>
        </g>
      ))}
      {org.edges.map((e) => (
        <polyline key={e.id} points={e.points.map((p) => p.join(",")).join(" ")} fill="none" stroke="#222" strokeWidth="1.6" strokeDasharray={e.dashed ? "6 5" : undefined} markerEnd="url(#org-flecha)" strokeLinejoin="round" />
      ))}
      {org.nodes.map((n) => {
        const t = TONES[n.tone];
        const total = n.lines.length * LINE_H;
        const y0 = n.y + (n.h - total) / 2 + LINE_H * 0.72;
        const left = n.align === "left";
        return (
          <g key={n.id}>
            <rect x={n.x} y={n.y} width={n.w} height={n.h} rx="8" fill={t.fill} stroke={t.stroke} strokeWidth={n.tone === "vacant" ? 2 : 1} />
            {n.lines.map((l, i) => (
              <text key={i} x={left ? n.x + 16 : n.x + n.w / 2} y={y0 + i * LINE_H} textAnchor={left ? "start" : "middle"} fontSize="13.5" fontWeight={l.b ? 700 : 400} fill={t.text}>{l.t}</text>
            ))}
          </g>
        );
      })}
    </svg>
  );
}
