// Logs técnicos do administrador (GET /api/gestao/sistema/logs, migrações 0038 e 0040): entradas no sistema,
// envios de notificação e ações da administração, com filtros, contagem por resultado e agrupamento por dia.
// Atividade das equipes continua em Log de atividade.
import { Fragment, useEffect, useState } from "react";
import { LogIn, Search, Send, ShieldCheck, X } from "lucide-react";
import { api } from "../../api.js";
import { Badge, Button, Card, Empty, LoadingCard, displayName, formatDateTime, number, timeAgo } from "../../components/ui.jsx";

const TABS = [
  ["acessos", "Acessos", LogIn, "Logins na equipe e na Gestão, com senhas incorretas e bloqueios. Guardado por 90 dias."],
  ["envios", "Envios", Send, "Cada notificação por canal externo: enviada, na fila ou com falha, com o motivo."],
  ["administracao", "Administração", ShieldCheck, "Ações da administração geral e operações negadas, da auditoria do banco."],
];
const OUTCOME = { sucesso: ["Entrou", "success"], senha_incorreta: ["Senha incorreta", "warning"], bloqueado: ["Bloqueado", "danger"] };
const AREA = { equipe: "Equipe", gestao: "Gestão", desconhecida: "Usuário inexistente" };
const DELIVERY = { sent: ["Enviado", "success"], failed: ["Falhou", "danger"], pending: ["Na fila", "neutral"], sending: ["Enviando", "info"] };
const CHANNEL = { email: "E-mail", telegram: "Telegram", slack: "Slack", whatsapp: "WhatsApp" };
// Ações registradas na auditoria, em linguagem de quem administra.
const ACTIONS = {
  "general_admin.granted": "Administrador cadastrado", "general_admin.revoked": "Administrador revogado",
  "general_admin.password_set": "Senha de administrador redefinida", "account.password_changed": "Troca da própria senha",
  "account.created": "Conta criada", "account.disabled": "Conta desativada", "account.deleted": "Conta excluída",
  "account.password_reset": "Senha redefinida", "group.created": "Grupo criado", "notice.created": "Aviso publicado",
  "team_lead.granted": "Liderança atribuída", "team_lead.revoked": "Liderança retirada",
};

// Resultado de cada log: [valor da API, rótulo do filtro].
const RESULTS = {
  acessos: [["sucesso", "Entrou"], ["senha_incorreta", "Senha incorreta"], ["bloqueado", "Bloqueado"]],
  envios: [["sent", "Enviado"], ["failed", "Falhou"], ["pending", "Na fila"], ["sending", "Enviando"]],
  administracao: [["success", "Concluída"], ["denied", "Negada"], ["failure", "Falhou"]],
};
const PERIODS = [["24h", "Últimas 24 h"], ["7d", "Últimos 7 dias"], ["30d", "Últimos 30 dias"], ["90d", "Últimos 90 dias"], ["", "Tudo"]];
const PLACEHOLDER = {
  acessos: "Buscar por usuário, nome ou IP",
  envios: "Buscar por notificação, pessoa ou erro",
  administracao: "Buscar por ação, quem fez, alvo ou grupo",
};
const EMPTY_FILTERS = { busca: "", resultado: "", periodo: "7d", area: "", canal: "" };

const timeFormat = new Intl.DateTimeFormat("pt-BR", { hour: "2-digit", minute: "2-digit" });
const dayFormat = new Intl.DateTimeFormat("pt-BR", { weekday: "long", day: "2-digit", month: "2-digit", year: "numeric" });
const dayKey = (value) => { const date = new Date(value); return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`; };
function clock(value) { return timeFormat.format(new Date(value)); }
function dayLabel(value) {
  const today = new Date();
  const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1);
  if (dayKey(value) === dayKey(today)) return "Hoje";
  if (dayKey(value) === dayKey(yesterday)) return "Ontem";
  const text = dayFormat.format(new Date(value));
  return text.charAt(0).toUpperCase() + text.slice(1);
}
// IPv6 completo ocupa a linha inteira: mostra o começo e o fim, o endereço todo fica no título.
function shortIp(ip) {
  if (!ip) return "—";
  return ip.length > 22 ? `${ip.slice(0, 9)}…${ip.slice(-8)}` : ip;
}
function byDay(items) {
  const groups = [];
  for (const item of items) {
    const key = dayKey(item.at);
    if (groups.at(-1)?.key !== key) groups.push({ key, label: dayLabel(item.at), items: [] });
    groups.at(-1).items.push(item);
  }
  return groups;
}

function initialTab() {
  const tab = new URLSearchParams(location.search).get("tipo");
  return TABS.some(([key]) => key === tab) ? tab : "acessos";
}

function Row({ kind, item }) {
  if (kind === "acessos") {
    const [label, tone] = OUTCOME[item.outcome] ?? [item.outcome ?? "—", "neutral"];
    return (
      <tr>
        <td className="nowrap mono" data-label="Hora" title={formatDateTime(item.at)}>{clock(item.at)}</td>
        <td className="primary-cell" data-label="Conta">
          <strong className="mono">{item.username ?? "—"}</strong>
          <span>{item.name ? displayName(item.name) : AREA[item.area]}</span>
        </td>
        <td data-label="Área">{AREA[item.area]}</td>
        <td data-label="Resultado"><Badge tone={tone}>{label}</Badge></td>
        <td data-label="Origem"><span className="mono log-ip" title={item.ip ?? ""}>{shortIp(item.ip)}</span> <span className="subtle">{item.via === "tunel" ? "túnel" : "local"}</span></td>
      </tr>
    );
  }
  if (kind === "envios") {
    const [label, tone] = DELIVERY[item.status] ?? [item.status, "neutral"];
    return (
      <tr>
        <td className="nowrap mono" data-label="Hora" title={formatDateTime(item.at)}>{clock(item.at)}</td>
        <td className="primary-cell" data-label="Notificação"><strong>{item.title}</strong><span>{item.name ? displayName(item.name) : item.username}</span></td>
        <td data-label="Canal">{CHANNEL[item.channel] ?? item.channel}</td>
        <td data-label="Situação"><Badge tone={tone}>{label}</Badge>{item.attempts > 1 && <span className="subtle"> {item.attempts} tentativas</span>}</td>
        <td data-label="Erro">{item.error ? <span className="mono job-error">{item.error}</span> : <span className="subtle">—</span>}</td>
      </tr>
    );
  }
  return (
    <tr>
      <td className="nowrap mono" data-label="Hora" title={formatDateTime(item.at)}>{clock(item.at)}</td>
      <td className="primary-cell" data-label="Ação"><strong>{ACTIONS[item.action] ?? item.action}</strong><span className="mono">{item.action}</span></td>
      <td data-label="Quem">{item.actor ? displayName(item.actor) : "—"}</td>
      <td data-label="Alvo">{item.target ? displayName(item.target) : item.group ?? "—"}</td>
      <td data-label="Resultado">{item.outcome === "success" ? <Badge tone="success">Concluída</Badge> : <Badge tone="danger">{item.outcome === "denied" ? "Negada" : "Falhou"}</Badge>}</td>
    </tr>
  );
}

const HEADERS = {
  acessos: ["Hora", "Conta", "Área", "Resultado", "Origem"],
  envios: ["Hora", "Notificação", "Canal", "Situação", "Erro"],
  administracao: ["Hora", "Ação", "Quem", "Alvo", "Resultado"],
};

function Filters({ tab, filters, setFilters, summary }) {
  const set = (key, value) => setFilters((current) => ({ ...current, [key]: value }));
  const dirty = Object.entries(filters).some(([key, value]) => value !== EMPTY_FILTERS[key]);
  const total = summary?.total;
  const count = (key) => summary?.by_result?.[key] ?? 0;
  return (
    <div className="log-filters">
      <div className="log-filter-row">
        <div className="input-icon log-search">
          <Search size={18} aria-hidden="true" />
          <input className="input" type="search" maxLength={100} placeholder={PLACEHOLDER[tab]} aria-label="Buscar no log"
            value={filters.busca} onChange={(event) => set("busca", event.target.value)} />
        </div>
        <select className="select" aria-label="Período" value={filters.periodo} onChange={(event) => set("periodo", event.target.value)}>
          {PERIODS.map(([value, label]) => <option key={value || "tudo"} value={value}>{label}</option>)}
        </select>
        {tab === "acessos" && (
          <select className="select" aria-label="Área" value={filters.area} onChange={(event) => set("area", event.target.value)}>
            <option value="">Todas as áreas</option>
            <option value="equipe">Equipe</option>
            <option value="gestao">Gestão</option>
            <option value="desconhecida">Usuário inexistente</option>
          </select>
        )}
        {tab === "envios" && (
          <select className="select" aria-label="Canal" value={filters.canal} onChange={(event) => set("canal", event.target.value)}>
            <option value="">Todos os canais</option>
            {Object.entries(CHANNEL).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        )}
        {dirty && <Button size="sm" variant="ghost" icon={X} onClick={() => setFilters(EMPTY_FILTERS)}>Limpar filtros</Button>}
      </div>
      <div className="chips" role="group" aria-label="Filtrar por resultado">
        <button type="button" className="chip" aria-pressed={!filters.resultado} onClick={() => set("resultado", "")}>
          Todos{total !== undefined && <b> {number.format(total)}</b>}
        </button>
        {RESULTS[tab].map(([value, label]) => (
          <button key={value} type="button" className="chip" aria-pressed={filters.resultado === value}
            disabled={summary && !count(value) && filters.resultado !== value}
            onClick={() => set("resultado", filters.resultado === value ? "" : value)}>
            {label}{summary && <b> {number.format(count(value))}</b>}
          </button>
        ))}
      </div>
    </div>
  );
}

export default function SystemLogs() {
  const [tab, setTab] = useState(initialTab);
  const [filters, setFilters] = useState(EMPTY_FILTERS);
  // Busca com espera curta: não consulta a cada tecla.
  const [busca, setBusca] = useState("");
  // A página carregada guarda a aba e os filtros de origem: ao trocar, o render seguinte ainda tem os itens anteriores
  // (o efeito só limpa depois), e desenhar linhas de "envios" como "acessos" derrubava a tela.
  const query = JSON.stringify({ tab, ...filters, busca });
  const [page, setPage] = useState({ query, items: [], summary: null });
  const items = page.query === query ? page.items : [];
  const [more, setMore] = useState(false);
  const [state, setState] = useState({ loading: true, error: null });

  useEffect(() => {
    const timer = setTimeout(() => setBusca(filters.busca.trim()), 300);
    return () => clearTimeout(timer);
  }, [filters.busca]);

  const fetchPage = async (before) => {
    const params = new URLSearchParams({ tipo: tab, limite: "50", periodo: filters.periodo });
    for (const [key, value] of [["busca", busca], ["resultado", filters.resultado], ["area", tab === "acessos" ? filters.area : ""],
      ["canal", tab === "envios" ? filters.canal : ""], ["antes", before]]) {
      if (value) params.set(key, value);
    }
    return api(`/api/gestao/sistema/logs?${params}`);
  };

  useEffect(() => {
    let active = true;
    setState({ loading: true, error: null });
    history.replaceState(null, "", tab === "acessos" ? "/gestao/logs" : `/gestao/logs?tipo=${tab}`);
    fetchPage().then(
      (result) => { if (active) { setPage({ query, items: result.items, summary: result.summary }); setMore(result.more); setState({ loading: false, error: null }); } },
      (error) => active && setState({ loading: false, error }),
    );
    return () => { active = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query]);

  const changeTab = (key) => {
    if (key === tab) return;
    setFilters((current) => ({ ...EMPTY_FILTERS, periodo: current.periodo }));
    setBusca("");
    setTab(key);
  };

  const loadMore = async () => {
    setState({ loading: true, error: null });
    try {
      const result = await fetchPage(items[items.length - 1].at);
      setPage((current) => (current.query === query ? { ...current, items: [...current.items, ...result.items] } : current));
      setMore(result.more);
      setState({ loading: false, error: null });
    } catch (error) {
      setState({ loading: false, error });
    }
  };

  const current = TABS.find(([key]) => key === tab);
  const summary = page.query === query ? page.summary : null;
  const filtered = filters.busca || filters.resultado || filters.area || filters.canal;
  const groups = byDay(items);
  return (
    <div className="page">
      <header className="page-head">
        <div>
          <p className="overline">Central técnica</p>
          <h1>Logs técnicos</h1>
          <p>{current[3]}</p>
        </div>
      </header>
      <div className="segmented" role="group" aria-label="Tipo de log">
        {TABS.map(([key, label, Icon]) => (
          <button key={key} type="button" aria-pressed={tab === key} onClick={() => changeTab(key)}>
            <Icon size={15} aria-hidden="true" style={{ verticalAlign: "-2px", marginRight: 6 }} />{label}
          </button>
        ))}
      </div>
      <Card flush>
        <Filters tab={tab} filters={filters} setFilters={setFilters} summary={summary} />
        {(state.loading || page.query !== query) && items.length === 0 ? <div style={{ padding: "0 24px 24px" }}><LoadingCard lines={6} /></div>
          : state.error && items.length === 0 ? <Empty title="Não foi possível carregar o log">{state.error.message}</Empty>
            : items.length === 0 ? (
              <Empty title={filtered ? "Nada encontrado com esses filtros" : "Nenhum registro no período"}
                action={filtered ? <Button size="sm" onClick={() => setFilters(EMPTY_FILTERS)}>Limpar filtros</Button> : null}>
                {filtered ? "Tente outra busca ou amplie o período." : tab === "acessos" ? "As entradas passam a ser registradas a partir da versão 0038."
                  : tab === "envios" ? "Nenhuma notificação foi para e-mail, Telegram, Slack ou WhatsApp no período."
                    : "Nenhuma ação da administração registrada no período."}
              </Empty>
            ) : (
              <>
                <div className="table-wrap">
                  <table className="table responsive log-table">
                    <thead><tr>{HEADERS[tab].map((header) => <th key={header}>{header}</th>)}</tr></thead>
                    <tbody>
                      {groups.map((group) => (
                        <Fragment key={group.key}>
                          <tr className="log-day"><th colSpan={5} scope="rowgroup">{group.label} <span>{group.items.length} {group.items.length === 1 ? "registro" : "registros"}{more && group === groups.at(-1) ? " carregados" : ""}</span></th></tr>
                          {group.items.map((item) => <Row key={item.id} kind={tab} item={item} />)}
                        </Fragment>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="card-foot spread">
                  <span className="subtle">
                    {number.format(items.length)} de {number.format(summary ? (filters.resultado ? summary.by_result?.[filters.resultado] ?? 0 : summary.total) : items.length)}
                    {" "}{items.length === 1 ? "registro" : "registros"} · mais recente {timeAgo(items[0].at)}
                  </span>
                  {more && <Button size="sm" loading={state.loading} onClick={loadMore}>Carregar mais</Button>}
                </div>
              </>
            )}
      </Card>
    </div>
  );
}
