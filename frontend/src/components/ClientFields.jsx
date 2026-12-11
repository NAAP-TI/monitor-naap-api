// Campos compartilhados para cadastrar clientes (prefeituras e entidades).
// O município vem sempre da tabela oficial do IBGE e o CNPJ é conferido na Receita/PNCP,
// para que não se cadastre um código trocado nem o CNPJ de um município em outro.
// O servidor repete as mesmas conferências; aqui elas só antecipam o aviso.
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { CheckCircle2, MapPin, SearchCheck, TriangleAlert } from "lucide-react";
import { api } from "../api.js";
import { validCnpj } from "../tools/calculators.jsx";
import { Button } from "./ui.jsx";

let catalog = null;

const fold = (value) => value.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();

export function useMunicipios() {
  const [list, setList] = useState(catalog && !(catalog instanceof Promise) ? catalog : null);
  useEffect(() => {
    if (list) return undefined;
    let alive = true;
    if (!(catalog instanceof Promise)) {
      catalog = api("/api/municipios")
        .then((rows) => (catalog = rows.map(([ibge, name, uf]) => ({ ibge, name, uf, key: fold(`${name} ${uf}`) }))))
        .catch((error) => {
          catalog = null;
          throw error;
        });
    }
    catalog.then((rows) => alive && setList(rows)).catch(() => alive && setList([]));
    return () => {
      alive = false;
    };
  }, [list]);
  return list;
}

export const cityLabel = (city) => (city ? `${city.name} – ${city.uf}` : "");

/** Busca de município por nome, UF ou código IBGE. `value` é {ibge, name, uf} ou null. */
export function MunicipalityPicker({ label = "Município", value, onChange, autoFocus, only, error }) {
  const all = useMunicipios();
  const id = useId();
  const [query, setQuery] = useState(cityLabel(value));
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const listRef = useRef(null);

  useEffect(() => setQuery(cityLabel(value)), [value]);

  const pool = useMemo(() => (all && only ? all.filter((city) => only.includes(city.ibge)) : all), [all, only]);
  const matches = useMemo(() => {
    if (!pool) return [];
    const text = fold(query);
    if (!text || (value && query === cityLabel(value))) return only ? pool.slice(0, 50) : [];
    if (/^\d+$/.test(text)) return pool.filter((city) => city.ibge.startsWith(text)).slice(0, 8);
    const words = text.replace(/[–-]/g, " ").split(/\s+/).filter(Boolean);
    const found = pool.filter((city) => words.every((word) => city.key.includes(word)));
    found.sort((a, b) => (b.key.startsWith(words[0]) - a.key.startsWith(words[0])) || a.name.localeCompare(b.name));
    return found.slice(0, 8);
  }, [pool, query, value, only]);

  const pick = (city) => {
    onChange(city);
    setQuery(cityLabel(city));
    setOpen(false);
  };

  const keyDown = (event) => {
    if (!open || !matches.length) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const next = (active + (event.key === "ArrowDown" ? 1 : matches.length - 1)) % matches.length;
      setActive(next);
      listRef.current?.children[next]?.scrollIntoView({ block: "nearest" });
    } else if (event.key === "Enter") {
      event.preventDefault();
      pick(matches[active]);
    } else if (event.key === "Escape") {
      setOpen(false);
    }
  };

  return (
    <div className="field city-picker">
      <label htmlFor={id}>{label}</label>
      <div className="city-input">
        <MapPin size={16} aria-hidden="true" />
        <input
          id={id}
          className="input"
          role="combobox"
          aria-expanded={open && matches.length > 0}
          aria-controls={`${id}-list`}
          aria-autocomplete="list"
          autoComplete="off"
          autoFocus={autoFocus}
          placeholder={all ? "Digite o nome ou o código IBGE" : "Carregando municípios…"}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setActive(0);
            setOpen(true);
            if (value) onChange(null);
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => setTimeout(() => setOpen(false), 120)}
          onKeyDown={keyDown}
        />
        {value && <span className="mono city-code">IBGE {value.ibge}</span>}
      </div>
      {open && matches.length > 0 && (
        <ul className="city-options" id={`${id}-list`} role="listbox" ref={listRef}>
          {matches.map((city, index) => (
            <li
              key={city.ibge}
              role="option"
              aria-selected={index === active}
              onMouseDown={(event) => {
                event.preventDefault();
                pick(city);
              }}
              onMouseEnter={() => setActive(index)}
            >
              <span>{city.name} <span className="subtle">– {city.uf}</span></span>
              <span className="mono subtle">{city.ibge}</span>
            </li>
          ))}
        </ul>
      )}
      {error ? <small className="error" role="alert">{error}</small>
        : <small>{value ? "Código e nome conferidos na tabela oficial do IBGE." : "Escolha da lista: o código IBGE é preenchido sozinho."}</small>}
    </div>
  );
}

/**
 * Campo de CNPJ com conferência dos dígitos e consulta à Receita/PNCP.
 * `city` é o município escolhido; `onResult` recebe {cnpj, name, municipalities} quando a consulta responde.
 */
export function CnpjField({ city, onResult, autoFocus }) {
  const id = useId();
  const [text, setText] = useState("");
  const [state, setState] = useState({ status: "idle" });
  const asked = useRef("");
  const local = validCnpj(text);
  const complete = local.value.length === 14;

  const check = async (cnpj) => {
    asked.current = cnpj;
    setState({ status: "loading" });
    try {
      const result = await api(`/api/cnpj?numero=${encodeURIComponent(cnpj)}`);
      if (asked.current !== cnpj) return;
      setState({ status: "found", result });
      onResult?.(result);
    } catch (failure) {
      if (asked.current !== cnpj) return;
      setState({ status: failure.status === 404 ? "unknown" : failure.status === 422 ? "invalid" : "offline", message: failure.message });
      onResult?.(null);
    }
  };

  useEffect(() => {
    if (complete && local.valid && asked.current !== local.value) check(local.value);
    if (!complete || !local.valid) {
      asked.current = "";
      setState({ status: "idle" });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [local.value, local.valid]);

  const result = state.result;
  const belongs = result && city ? result.municipalities.some((item) => item.ibge === city.ibge) : null;
  const seats = result?.municipalities.map((item) => `${item.name} – ${item.uf}`).join(", ");

  let message = <small>Os dígitos e o município do CNPJ são conferidos antes de salvar.</small>;
  if (complete && !local.valid) {
    message = <small className="error" role="alert">Dígitos verificadores não conferem: provavelmente há um número trocado.</small>;
  } else if (state.status === "loading") {
    message = <small>Consultando Receita Federal…</small>;
  } else if (state.status === "unknown" || state.status === "invalid") {
    message = <small className="error" role="alert">{state.message}</small>;
  } else if (state.status === "offline") {
    message = <small>Consulta indisponível agora. O sistema confere de novo ao salvar.</small>;
  }

  return (
    <div className="stack" style={{ gap: 8 }}>
      <div className="field">
        <label htmlFor={id}>CNPJ da entidade</label>
        <div className="row" style={{ gap: 8 }}>
          <input
            id={id}
            className="input num"
            name="cnpj"
            required
            maxLength={18}
            autoComplete="off"
            autoFocus={autoFocus}
            placeholder="00.000.000/0000-00"
            value={text}
            aria-invalid={complete && !local.valid ? true : undefined}
            onChange={(event) => setText(event.target.value)}
            style={{ flex: 1 }}
          />
          <Button type="button" icon={SearchCheck} disabled={!complete || !local.valid} loading={state.status === "loading"} onClick={() => check(local.value)}>
            Conferir
          </Button>
        </div>
        {message}
      </div>
      {result && (
        <div className={`cnpj-result ${belongs === false ? "danger" : "ok"}`} role="status">
          {belongs === false ? <TriangleAlert size={18} aria-hidden="true" /> : <CheckCircle2 size={18} aria-hidden="true" />}
          <div>
            <strong>{result.name}</strong>
            <span>
              {result.source === "pncp" ? "PNCP" : "Receita Federal"} · sede em {seats || "município não informado"}
            </span>
            {belongs === false && (
              <span className="cnpj-warning">Este CNPJ não é de {cityLabel(city)}. Confira o número ou escolha o município certo.</span>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/** Verdadeiro quando a consulta mostrou que o CNPJ é de outro município (o servidor também recusa). */
export const cnpjMismatch = (result, city) => Boolean(result && city && !result.municipalities.some((item) => item.ibge === city.ibge));
