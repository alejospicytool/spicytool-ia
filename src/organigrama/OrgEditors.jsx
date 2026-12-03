// "Quién puede editar el organigrama": solo lo ve y lo toca un admin. Los admins siempre pueden; acá se suman o sacan los demás usuarios.
import { useState } from "react";

const nombre = (u) => u.first_name || String(u.email || "").split("@")[0];

export default function OrgEditors({ sb, allUsers, editorIds, onChanged }) {
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  const otros = (allUsers || []).filter((u) => u.role !== "admin" && u.role !== "vendedor");
  async function toggle(u, on) {
    setBusy(u.user_id); setErr("");
    const { error } = on
      ? await sb.from("org_chart_editors").insert({ user_id: u.user_id })
      : await sb.from("org_chart_editors").delete().eq("user_id", u.user_id);
    setBusy("");
    if (error) setErr(error.message); else onChanged();
  }
  return (
    <div className="spicy-card" style={{ marginTop: 16 }}>
      <div style={{ fontSize: 14, fontWeight: 700, color: "#111" }}>Quién puede editar el organigrama</div>
      <div style={{ fontSize: 12, color: "#888", margin: "2px 0 10px" }}>Los admins siempre pueden. Marcá a quien más pueda hacerlo; el resto solo lo ve.</div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
        {otros.map((u) => (
          <label key={u.user_id} style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13, padding: "5px 10px", border: "1px solid #EBEBEB", borderRadius: 8, background: editorIds.includes(u.user_id) ? "#EEF4FF" : "#fff" }}>
            <input type="checkbox" disabled={busy === u.user_id} checked={editorIds.includes(u.user_id)} onChange={(e) => toggle(u, e.target.checked)} />
            {nombre(u)}
          </label>
        ))}
      </div>
      {err && <div style={{ fontSize: 12, color: "#C42F2F", marginTop: 8 }}>{err}</div>}
    </div>
  );
}
