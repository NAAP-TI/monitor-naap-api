import { useEffect, useState } from "react";
import { api } from "../../api.js";
import { Field } from "../../components/ui.jsx";

export function useGroups() {
  const [groups, setGroups] = useState(null);
  const [error, setError] = useState(null);
  const load = () => api("/api/gestao").then(setGroups, setError);
  useEffect(() => { load(); }, []);
  return { groups, error, reload: load };
}

export function GroupPicker({ groups, value, onChange }) {
  return (
    <Field label="Grupo" className="group-picker">
      <select className="select" value={value ?? ""} onChange={(event) => onChange(event.target.value)} style={{ minWidth: 240 }}>
        {(groups ?? []).map((group) => <option key={group.id} value={group.id}>{group.name}</option>)}
      </select>
    </Field>
  );
}

export function useSelectedGroup(groups) {
  const [selected, setSelected] = useState(() => new URLSearchParams(location.search).get("grupo"));
  useEffect(() => {
    if (groups?.length && !groups.some((group) => group.id === selected)) setSelected(groups[0].id);
  }, [groups, selected]);
  const change = (id) => {
    setSelected(id);
    history.replaceState(null, "", `${location.pathname}?grupo=${id}`);
  };
  return [selected, change];
}

export const change = (body) => api("/api/gestao", { method: "POST", body });

const fold = (value) => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();

/** Sugestão de usuário a partir do nome: "João Lucas" -> "joao.lucas". */
export function usernameFor(name) {
  const base = fold(name).replace(/[^a-z0-9]+/g, ".").replace(/^\.+|\.+$/g, "").slice(0, 60);
  return base.length >= 3 ? base : `${base || "pessoa"}.naap`;
}
