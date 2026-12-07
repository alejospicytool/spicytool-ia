// Caja de texto con autocompletado de @menciones: al escribir @ aparece la lista de personas del CRM; con las flechas y Enter (o tocando) se elige.
// Es controlada: value / onChange(texto) y onPick(user_id) avisa a quién se eligió (el que la usa decide qué hacer con la lista).
import { useLayoutEffect, useRef, useState } from "react";
import { activeQuery, filterUsers, insertMention } from "./crmComments.js";

export default function MentionBox({ value, onChange, onPick, users, labels, placeholder, rows = 3, disabled = false, autoFocus = false, ariaLabel }) {
  const ref = useRef(null);
  const nextCaret = useRef(null);
  const [caret, setCaret] = useState(0);
  const [idx, setIdx] = useState(0);
  const [closed, setClosed] = useState(false); // Esc cierra la lista hasta que se vuelva a escribir

  const q = closed ? null : activeQuery(value, caret);
  const options = q ? filterUsers(users, labels, q.query) : [];
  const open = options.length > 0;
  const sel = Math.min(idx, Math.max(options.length - 1, 0));

  useLayoutEffect(() => {
    if (nextCaret.current != null && ref.current) { ref.current.setSelectionRange(nextCaret.current, nextCaret.current); ref.current.focus(); nextCaret.current = null; }
  });

  function choose(u) {
    const r = insertMention(value, q, labels[u.user_id], caret);
    nextCaret.current = r.caret; setCaret(r.caret); setIdx(0);
    onChange(r.text);
    if (onPick) onPick(u.user_id);
  }
  function keyDown(e) {
    if (!open) return;
    if (e.key === "ArrowDown") { e.preventDefault(); setIdx((sel + 1) % options.length); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setIdx((sel - 1 + options.length) % options.length); }
    else if (e.key === "Enter" || e.key === "Tab") { e.preventDefault(); choose(options[sel]); }
    else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setClosed(true); }
  }

  return (
    <div style={{ position: "relative" }}>
      <textarea ref={ref} className="spicy-input" rows={rows} value={value} disabled={disabled} autoFocus={autoFocus} placeholder={placeholder} aria-label={ariaLabel}
        aria-autocomplete="list" aria-expanded={open}
        style={{ width: "100%", minHeight: 0, resize: "vertical" }}
        onChange={(e) => { setClosed(false); setIdx(0); setCaret(e.target.selectionStart); onChange(e.target.value); }}
        onKeyDown={keyDown}
        onKeyUp={(e) => setCaret(e.target.selectionStart)}
        onClick={(e) => setCaret(e.target.selectionStart)}
        onBlur={() => setTimeout(() => setClosed(true), 150)}
        onFocus={() => setClosed(false)} />
      {open && (
        <ul role="listbox" style={{ position: "absolute", left: 0, right: 0, bottom: "100%", margin: "0 0 4px", padding: 4, listStyle: "none", background: "#fff", border: "1px solid #E3E3E8", borderRadius: 10, boxShadow: "0 6px 20px rgba(0,0,0,.12)", zIndex: 5, maxHeight: 220, overflowY: "auto" }}>
          {options.map((u, i) => (
            <li key={u.user_id} role="option" aria-selected={i === sel}
              onMouseDown={(e) => { e.preventDefault(); choose(u); }} onMouseEnter={() => setIdx(i)}
              style={{ padding: "6px 10px", borderRadius: 7, cursor: "pointer", fontSize: 13, display: "flex", justifyContent: "space-between", gap: 10, background: i === sel ? "#FFF1E8" : "transparent" }}>
              <b style={{ fontWeight: 600 }}>@{labels[u.user_id]}</b>
              <span style={{ color: "#999", fontSize: 12, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{u.email}</span>
            </li>))}
        </ul>
      )}
    </div>
  );
}
