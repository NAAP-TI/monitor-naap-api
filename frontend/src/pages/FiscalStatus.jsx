// Situação fiscal dos municípios (migração 0035): exigências do CAUC (Tesouro Nacional) e entregas no Siconfi.
// Contador e líder veem os municípios da própria carteira; diretor e administração, todos os clientes da empresa.
// Os detalhes por município também aparecem no painel do cliente (ClientPanel.jsx).
import { useMemo, useState } from "react";
import { AlertTriangle, CalendarClock, ChevronDown, ExternalLink, Landmark, Search, ShieldCheck } from "lucide-react";
import { api } from "../api.js";
import { Badge, Callout, Card, Empty, LoadingCard, Metric, formatDate, number, timeAgo, useLoad } from "../components/ui.jsx";

const FILTERS = [["todos", "Todos"], ["pendente", "Com pendência"], ["vencendo", "Vencendo"], ["regular", "Em dia"]];
const PERIODICITY = { B: "bim.", Q: "quad.", S: "sem.", M: "mês", A: "anual" };
const SICONFI_STATUS = { HO: "Homologado", RE: "Retificado", RT: "Retificado" };
const fold = (text) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

function stateBadge(entry, searched) {
  if (!entry) return <Badge tone="neutral">Sem informação</Badge>;
  const { state, value } = entry;
  if (state === "pendente") return <Badge tone="danger">{value === "!" ? "Pendente" : `Venceu em ${formatDate(value)}`}</Badge>;
  if (state === "vencendo") return <Badge tone="warning">Vence em {formatDate(value)}</Badge>;
  if (state === "regular") return <Badge tone="success">{value === searched ? "Conferida no dia" : `Válida até ${formatDate(value)}`}</Badge>;
  if (state === "desabilitado") return <Badge tone="neutral">Desabilitado</Badge>;
  return <Badge tone="neutral">Sem informação</Badge>;
}

function tone(city) {
  if (!city.searched_on) return "neutral";
  if (city.counts.pendente) return "danger";
  return city.counts.vencendo ? "warning" : "success";
}

export function CaucDetail({ city, items }) {
  const sections = useMemo(() => {
    const result = [];
    for (const item of items) {
      if (!(item.code in city.items)) continue;
      const last = result.at(-1);
      if (last?.section === item.section) last.items.push(item); else result.push({ section: item.section, items: [item] });
    }
    return result;
  }, [city, items]);
  return (
    <div className="fiscal-sections">
      {sections.map(({ section, items: rows }) => (
        <section key={section}>
          <h4 className="overline">{section}</h4>
          <ul className="fiscal-items">
            {rows.map((item) => (
              <li key={item.code} className={`fiscal-item ${city.items[item.code]?.state ?? ""}`}>
                <span className="fiscal-code">{item.code}</span>
                <span className="grow">{item.label}</span>
                {stateBadge(city.items[item.code], city.searched_on)}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

// Extrato do Siconfi resumido por órgão e demonstrativo: períodos entregues e data da última entrega.
export function SiconfiDetail({ years }) {
  if (!years.length) {
    return <p className="subtle">O extrato de entregas do Siconfi deste município ainda não foi consultado. O monitor consulta uma vez por dia.</p>;
  }
  return years.map(({ year, deliveries, fetched_at: fetched }) => {
    const groups = new Map();
    for (const row of deliveries) {
      const key = `${row.institution}|${row.deliverable}`;
      const entry = groups.get(key) ?? { ...row, periods: [], last: null, statuses: new Set() };
      if (row.period) entry.periods.push(row.period);
      if (row.date && (!entry.last || row.date > entry.last)) entry.last = row.date;
      if (row.status) entry.statuses.add(SICONFI_STATUS[row.status] ?? row.status);
      groups.set(key, entry);
    }
    return (
      <div key={year} className="fiscal-siconfi">
        <p className="overline">Exercício {year} <span className="subtle">· consultado {timeAgo(fetched)}</span></p>
        {groups.size === 0 ? <p className="subtle">Nenhuma entrega registrada no Siconfi para {year}.</p> : (
          <table className="table compact">
            <thead><tr><th>Órgão</th><th>Demonstrativo</th><th>Períodos</th><th>Última entrega</th></tr></thead>
            <tbody>
              {[...groups.values()].map((row) => (
                <tr key={`${row.institution}|${row.deliverable}`}>
                  <td data-label="Órgão">{row.institution.replace(/ - [A-Z]{2}$/, "")}</td>
                  <td data-label="Demonstrativo">{row.deliverable}{row.statuses.size > 0 && <div className="meta subtle">{[...row.statuses].join(", ")}</div>}</td>
                  <td data-label="Períodos">{row.periodicity === "A" ? "Anual" : `${[...new Set(row.periods)].sort((a, b) => a - b).join(", ")} (${PERIODICITY[row.periodicity] ?? row.periodicity})`}</td>
                  <td data-label="Última entrega">{row.last ? formatDate(row.last) : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    );
  });
}

export function History({ changes, items }) {
  if (!changes.length) return <p className="subtle">Nenhuma mudança registrada desde que o monitor começou a acompanhar este município.</p>;
  const label = Object.fromEntries(items.map((item) => [item.code, item.label]));
  return (
    <ul className="fiscal-history">
      {changes.map((change, index) => (
        <li key={`${change.item}-${change.searched_on}-${index}`}>
          <Badge tone={change.kind === "pendente" ? "danger" : "success"}>{change.kind === "pendente" ? "Ficou pendente" : "Regularizada"}</Badge>
          <span className="grow"><b>{change.item}</b> {label[change.item] ?? ""}</span>
          <span className="subtle">{formatDate(change.searched_on)}</span>
        </li>
      ))}
    </ul>
  );
}

function CityRow({ city, items, open, onToggle }) {
  const [tab, setTab] = useState("cauc");
  const t = tone(city);
  return (
    <li className={`fiscal-city ${t}${open ? " open" : ""}`}>
      <button type="button" className="fiscal-city-head" aria-expanded={open} onClick={onToggle}>
        <span className={`fiscal-dot ${t}`} aria-hidden="true" />
        <span className="grow">
          <strong>{city.name}{city.uf ? `-${city.uf}` : ""}</strong>
          <span className="meta subtle">
            {city.searched_on ? `CAUC de ${formatDate(city.searched_on)}` : "Ainda sem dados do CAUC"}
            {city.population ? ` · ${number.format(city.population)} hab.` : ""}
          </span>
        </span>
        <span className="fiscal-counts">
          {city.counts.pendente > 0 && <Badge tone="danger">{city.counts.pendente} pendente{city.counts.pendente > 1 ? "s" : ""}</Badge>}
          {city.counts.vencendo > 0 && <Badge tone="warning">{city.counts.vencendo} vencendo</Badge>}
          {city.searched_on && !city.counts.pendente && !city.counts.vencendo && <Badge tone="success">Em dia</Badge>}
          {(city.groups ?? []).map((group) => <Badge key={group} tone="neutral" plain>{group}</Badge>)}
        </span>
        <ChevronDown size={18} className="fiscal-chevron" aria-hidden="true" />
      </button>
      {open && (
        <div className="fiscal-body">
          <div className="segmented" role="group" aria-label={`Detalhes de ${city.name}`}>
            <button type="button" aria-pressed={tab === "cauc"} onClick={() => setTab("cauc")}>Exigências do CAUC</button>
            <button type="button" aria-pressed={tab === "history"} onClick={() => setTab("history")}>Mudanças <span className="subtle">{city.changes.length}</span></button>
            <button type="button" aria-pressed={tab === "siconfi"} onClick={() => setTab("siconfi")}>Entregas no Siconfi</button>
          </div>
          {tab === "cauc" && (city.searched_on ? <CaucDetail city={city} items={items} />
            : <p className="subtle">O relatório do CAUC ainda não trouxe este município. Confira se o código IBGE está correto no cadastro.</p>)}
          {tab === "history" && <History changes={city.changes} items={items} />}
          {tab === "siconfi" && <SiconfiDetail years={city.siconfi} />}
        </div>
      )}
    </li>
  );
}

export default function FiscalStatus() {
  const load = useLoad(() => api("/api/situacao-fiscal"));
  const [filter, setFilter] = useState("todos");
  const [query, setQuery] = useState("");
  const [group, setGroup] = useState("");
  const [open, setOpen] = useState(null);
  const data = load.data;
  const cities = data?.municipalities ?? [];
  const groups = useMemo(() => [...new Set(cities.flatMap((city) => city.groups ?? []))].sort(), [cities]);
  const totals = useMemo(() => ({
    pendente: cities.filter((city) => city.counts.pendente > 0).length,
    vencendo: cities.filter((city) => city.counts.vencendo > 0).length,
    regular: cities.filter((city) => city.searched_on && !city.counts.pendente && !city.counts.vencendo).length,
  }), [cities]);
  const visible = cities.filter((city) => (filter === "todos"
      || (filter === "regular" ? city.searched_on && !city.counts.pendente && !city.counts.vencendo : city.counts[filter] > 0))
    && (!group || (city.groups ?? []).includes(group))
    && (!query.trim() || fold(city.name).includes(fold(query.trim()))));
  const company = data?.scope === "empresa";
  const cauc = data?.sources?.cauc ?? {};
  const siconfi = data?.sources?.siconfi ?? {};

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <p className="overline">Situação fiscal</p>
          <h1>Situação fiscal dos municípios</h1>
          <p>
            Exigências do CAUC para receber transferências voluntárias da União e entregas no Siconfi
            {company ? " de todos os municípios atendidos pela empresa." : " dos municípios da sua carteira."}
          </p>
        </div>
        <a className="btn ghost sm" href="https://cauc.tesouro.gov.br/" target="_blank" rel="noopener noreferrer">
          Extrato oficial do CAUC <ExternalLink size={14} aria-hidden="true" />
        </a>
      </header>

      {load.loading && !data ? <LoadingCard lines={8} /> : load.error && !data ? (
        <Card><Empty title="Não foi possível carregar a situação fiscal">{load.error.message}</Empty></Card>
      ) : (
        <>
          {!cauc.searched_on && (
            <Callout tone="info">
              O monitor ainda não carregou o relatório do CAUC. Ele baixa o arquivo público do Tesouro uma vez por dia útil;
              os dados aparecem aqui depois da primeira carga.
            </Callout>
          )}
          {cauc.last_error && <Callout tone="warning">Última tentativa de atualizar o CAUC falhou ({formatDate(cauc.last_error_at)}): {cauc.last_error}</Callout>}

          {cities.length > 0 && (
            <div className="metrics balance-metrics">
              <Metric icon={Landmark} label="Municípios acompanhados" value={number.format(cities.length)} />
              <Metric icon={AlertTriangle} tone="danger" label="Com pendência" value={number.format(totals.pendente)} onClick={() => setFilter("pendente")} />
              <Metric icon={CalendarClock} tone="gold" label="Vencendo em 15 dias" value={number.format(totals.vencendo)} onClick={() => setFilter("vencendo")} />
              <Metric icon={ShieldCheck} tone="success" label="Em dia" value={number.format(totals.regular)} onClick={() => setFilter("regular")} />
            </div>
          )}

          {cities.length > 0 && (
            <div className="org-toolbar">
              <div className="segmented" role="group" aria-label="Filtrar municípios">
                {FILTERS.map(([key, text]) => (
                  <button key={key} type="button" aria-pressed={filter === key} onClick={() => setFilter(key)}>{text}</button>
                ))}
              </div>
              <div className="input-icon" style={{ width: "min(280px, 100%)" }}>
                <Search size={18} aria-hidden="true" />
                <input className="input" type="search" placeholder="Buscar município" value={query} onChange={(event) => setQuery(event.target.value)} aria-label="Buscar município" />
              </div>
              {groups.length > 1 && (
                <select className="select" value={group} onChange={(event) => setGroup(event.target.value)} aria-label="Grupo" style={{ width: "auto" }}>
                  <option value="">Todos os grupos</option>
                  {groups.map((name) => <option key={name} value={name}>{name}</option>)}
                </select>
              )}
            </div>
          )}

          <Card flush title="Municípios"
            description={[
              cauc.searched_on && `CAUC de ${formatDate(cauc.searched_on)} (atualizado ${timeAgo(cauc.last_ok_at)})`,
              siconfi.last_ok_at && `Siconfi consultado ${timeAgo(siconfi.last_ok_at)}`,
            ].filter(Boolean).join(" · ") || "Fontes: Tesouro Nacional (CAUC e Siconfi), dados abertos."}>
            {cities.length === 0 ? (
              <Empty title={company ? "Nenhum município nas carteiras" : "Nenhum município na sua carteira"}>
                {company ? "Os municípios aparecem aqui quando contadores e líderes os cadastram nas carteiras."
                  : "Cadastre prefeituras ou entidades em Minha carteira para acompanhar a situação fiscal do município."}
              </Empty>
            ) : visible.length === 0 ? (
              <Empty title="Nada encontrado com esses filtros">Mude o filtro, a busca ou o grupo.</Empty>
            ) : (
              <ul className="list">
                {visible.map((city) => (
                  <CityRow key={city.code} city={city} items={data.items} open={open === city.code}
                    onToggle={() => setOpen(open === city.code ? null : city.code)} />
                ))}
              </ul>
            )}
          </Card>
          <p className="subtle" style={{ fontSize: 13 }}>
            A data de cada exigência é a validade da comprovação registrada no CAUC. "Pendente" significa que o CAUC não conseguiu
            comprovar a exigência na data da pesquisa. O extrato oficial continua sendo o documento válido para convênios.
          </p>
        </>
      )}
    </div>
  );
}
