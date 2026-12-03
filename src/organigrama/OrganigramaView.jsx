// Pantalla "Organigrama" (sección Equipo): la ve cualquier persona con sesión. Lee la tabla org_chart; por ahora solo se edita desde la base (admin).
import { useEffect, useState } from "react";
import OrgChart from "./OrgChart.jsx";
import { cleanOrg } from "./orgData.js";

export default function OrganigramaView({ sb }) {
  const [state, setState] = useState({ loading: true, org: null, error: "", at: "" });
  useEffect(() => {
    let alive = true;
    sb.from("org_chart").select("data,updated_at").eq("id", 1).maybeSingle().then(({ data, error }) => {
      if (!alive) return;
      if (error) setState({ loading: false, org: null, error: error.message, at: "" });
      else if (!data) setState({ loading: false, org: null, error: "", at: "" });
      else setState({ loading: false, org: cleanOrg(data.data), error: "", at: data.updated_at || "" });
    });
    return () => { alive = false; };
  }, [sb]);
  if (state.loading) return <div style={{ fontSize: 13, color: "#888", padding: "2rem 0" }}>Cargando organigrama…</div>;
  if (state.error) return <div className="spicy-card" style={{ color: "#C42F2F", fontSize: 13 }}>No se pudo cargar el organigrama: {state.error}</div>;
  if (!state.org) return <div className="spicy-card" style={{ fontSize: 13, color: "#888" }}>Todavía no hay un organigrama cargado.</div>;
  const { org, at } = state;
  return (
    <>
      <div style={{ fontSize: 22, fontWeight: 700, color: "#111" }}>{org.title}</div>
      {org.subtitle && <div style={{ fontSize: 15, color: "#555", margin: "4px 0 18px" }}>{org.subtitle}</div>}
      <div className="spicy-card" style={{ overflowX: "auto", paddingTop: 34 }}>
        <OrgChart org={org} />
        {org.legend && <div style={{ fontSize: 12, color: "#777", marginTop: 12 }}>{org.legend}</div>}
      </div>
      {at && <div style={{ fontSize: 11, color: "#aaa" }}>Última actualización: {new Date(at).toLocaleDateString("es-AR", { day: "numeric", month: "long", year: "numeric", timeZone: "America/Argentina/Buenos_Aires" })}</div>}
    </>
  );
}
