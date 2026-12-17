// Atividade das equipes: ações de contadores, líderes e diretores (a Gestão tem a própria auditoria em Logs técnicos).
// Filtros no servidor (migração 0045): pessoa, assunto, grupo, busca e período; a primeira página traz as pessoas do
// recorte com a quantidade de ações, para ver uma pessoa de cada vez em vez de todo mundo junto.
import { Fragment, useEffect, useState } from "react";
import { History, Search, Users, X } from "lucide-react";
import { api } from "../../api.js";
import { Badge, Button, Card, Empty, LoadingCard, displayName, initials, number, timeAgo } from "../../components/ui.jsx";
import { useGroups } from "./shared.jsx";

export const ACTIONS = {
  "portfolio.self_assigned": "adicionou à carteira",
  "portfolio.self_released": "removeu da carteira",
  "portfolio_note.updated": "atualizou a anotação de",
  "client_alerts.muted": "silenciou os alertas de",
  "client_alerts.enabled": "reativou os alertas de",
  "notice.created": "publicou o aviso",
  "notice.archived": "arquivou o aviso",
  "notice.deleted": "excluiu o aviso",
  "notice.restored": "restaurou o aviso",
  "request.created": "enviou a solicitação",
  "request.answered": "respondeu a solicitação",
  "request.declined": "recusou a solicitação",
  "account.password_changed": "trocou a própria senha",
  "notification_settings.updated": "ajustou os canais de notificação",
  "notification_preferences.updated": "ajustou as preferências de alerta",
  "balance.created": "criou a análise de balanço de",
  "balance.submitted": "enviou para análise com IA o balanço de",
  "balance.rules_started": "concluiu sem IA a análise de balanço de",
  "balance.notes_edited": "editou as notas explicativas de",
  "balance.deleted": "excluiu a análise de balanço de",
  "notes.created": "criou as notas explicativas de",
  "notes.deleted": "excluiu as notas explicativas de",
  "note_template.created": "enviou um modelo de notas do time",
  "note_template.deleted": "excluiu um modelo de notas do time",
  "routine.created": "criou a rotina",
  "routine.assigned": "atribuiu a rotina",
  "routine.archived": "arquivou a rotina",
  "routine.run_started": "iniciou a execução da rotina",
  "routine.proposed": "propôs um procedimento padrão",
  "routine.proposal_withdrawn": "retirou a proposta de procedimento",
  "suggestion.created": "enviou uma sugestão para o sistema",
  "suggestion.withdrawn": "excluiu uma sugestão ainda não analisada",
  "suggestion.triaged": "analisou a sugestão",
  "suggestion.status_changed": "mudou a situação da sugestão",
  "profile.changed": "atualizou o perfil",
  "account.created": "cadastrou a conta",
  "account.disabled": "desativou a conta",
  "account.deleted": "excluiu a conta",
  "account.moved": "mudou de grupo a conta",
  "account.password_reset": "redefiniu a senha de",
  "account.password_set_by_admin": "definiu a senha de",
  "account.password_policy_changed": "mudou a regra de senha de",
};

const AREA_NAME = {
  carteira: "na carteira", balancos: "em balanços", notas: "em notas explicativas", avisos: "em avisos",
  solicitacoes: "em solicitações", rotinas: "em rotinas", sugestoes: "em sugestões", conta: "na conta",
};
// Texto da ação: tradução conhecida ou, para ações novas, o assunto. Sem alvo, tira a preposição solta do fim.
export function actionText(event) {
  const text = ACTIONS[event.action];
  if (!text) return `registrou uma ação ${AREA_NAME[event.area] ?? "no sistema"}`;
  return event.target ? text : text.replace(/ (de|da|do|à|ao)$/, "");
}

const ROLE_LABEL = { lider: "Líder", contador: "Contador", diretor: "Diretor" };
const AREAS = [
  ["carteira", "Carteira"], ["balancos", "Balanços"], ["notas", "Notas explicativas"], ["avisos", "Avisos"],
  ["solicitacoes", "Solicitações"], ["rotinas", "Rotinas"], ["sugestoes", "Sugestões"], ["conta", "Conta e alertas"],
  ["outros", "Outros"],
];
const PERIODS = [["24h", "Últimas 24 h"], ["7d", "Últimos 7 dias"], ["30d", "Últimos 30 dias"], ["90d", "Últimos 90 dias"], ["", "Tudo"]];
const EMPTY = { busca: "", periodo: "30d", grupo: "", assunto: "" };

const exact = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short" });
const timeFormat = new Intl.DateTimeFormat("pt-BR", { hour: "2-digit", minute: "2-digit" });
const dayFormat = new Intl.DateTimeFormat("pt-BR", { weekday: "long", day: "2-digit", month: "2-digit", year: "numeric" });
const dayKey = (value) => { const date = new Date(value); return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`; };
function dayLabel(value) {
  const today = new Date();
  const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1);
  if (dayKey(value) === dayKey(today)) return "Hoje";
  if (dayKey(value) === dayKey(yesterday)) return "Ontem";
  const text = dayFormat.format(new Date(value));
  return text.charAt(0).toUpperCase() + text.slice(1);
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

// Usado também na Visão da operação (lista curta, com "há x minutos").
export function ActivityItem({ event, full }) {
  return (
    <li>
      <span>
        <strong>{displayName(event.actor)}</strong>
        {full && <> <Badge tone={event.role}>{ROLE_LABEL[event.role] ?? "Contador"}</Badge></>}
        {" "}{actionText(event)}
        {event.target && <> <strong className="activity-target">{event.target}</strong></>}
        <span className="subtle"> · {event.group} · <time dateTime={event.at} title={exact.format(new Date(event.at))}>{full ? exact.format(new Date(event.at)) : timeAgo(event.at)}</time></span>
      </span>
    </li>
  );
}

function People({ people, selected, onSelect, loading }) {
  const [find, setFind] = useState("");
  const needle = find.trim().toLowerCase();
  const visible = (people ?? []).filter((person) => !needle || `${person.name} ${person.username} ${person.group}`.toLowerCase().includes(needle));
  const total = (people ?? []).reduce((sum, person) => sum + person.count, 0);
  return (
    <Card className="activity-people" flush>
      <div className="activity-people-head">
        <h2><Users size={16} aria-hidden="true" /> Pessoas</h2>
        {(people?.length ?? 0) > 8 && (
          <input className="input" type="search" placeholder="Encontrar pessoa" value={find} aria-label="Encontrar pessoa"
            onChange={(event) => setFind(event.target.value)} />
        )}
      </div>
      <ul className="activity-people-list" aria-busy={loading}>
        <li>
          <button type="button" aria-pressed={!selected} onClick={() => onSelect("")}>
            <span className="avatar sm" aria-hidden="true"><Users size={14} /></span>
            <span className="grow"><strong>Todas as pessoas</strong><small>{people ? `${people.length} com atividade` : "…"}</small></span>
            <span className="activity-count">{number.format(total)}</span>
          </button>
        </li>
        {visible.map((person) => (
          <li key={person.username}>
            <button type="button" aria-pressed={selected === person.username} onClick={() => onSelect(person.username)}>
              <span className="avatar sm plum" aria-hidden="true">{initials(person.name)}</span>
              <span className="grow">
                <strong>{displayName(person.name)}</strong>
                <small>{ROLE_LABEL[person.role]} · {person.group} · {timeAgo(person.last_at)}</small>
              </span>
              <span className="activity-count">{number.format(person.count)}</span>
            </button>
          </li>
        ))}
        {people && visible.length === 0 && <li className="subtle activity-people-empty">Ninguém no período com esses filtros.</li>}
      </ul>
    </Card>
  );
}

function initialPerson() {
  return new URLSearchParams(location.search).get("pessoa") ?? "";
}

export default function Activity() {
  const { groups } = useGroups();
  const [filters, setFilters] = useState(EMPTY);
  const [person, setPerson] = useState(initialPerson);
  const [busca, setBusca] = useState("");
  const query = JSON.stringify({ ...filters, busca, person });
  const [page, setPage] = useState({ query: null, items: [], summary: null });
  const [people, setPeople] = useState(null);
  const [more, setMore] = useState(false);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState(null);
  const items = page.query === query ? page.items : [];
  const set = (key, value) => setFilters((current) => ({ ...current, [key]: value }));
  const clear = () => { setFilters(EMPTY); setPerson(""); };

  useEffect(() => {
    const timer = setTimeout(() => setBusca(filters.busca.trim()), 300);
    return () => clearTimeout(timer);
  }, [filters.busca]);

  const fetchPage = (before) => {
    const params = new URLSearchParams({ limite: "60" });
    for (const [key, value] of [["periodo", filters.periodo], ["grupo", filters.grupo], ["assunto", filters.assunto],
      ["busca", busca], ["pessoa", person], ["antes", before]]) {
      if (value) params.set(key, value);
    }
    return api(`/api/gestao/atividade?${params}`);
  };

  useEffect(() => {
    let active = true;
    setBusy(true);
    setError(null);
    history.replaceState(null, "", person ? `/gestao/atividade?pessoa=${encodeURIComponent(person)}` : "/gestao/atividade");
    fetchPage().then(
      (result) => {
        if (!active) return;
        setPage({ query, items: result.items, summary: result.summary });
        setPeople(result.summary?.people ?? []);
        setMore(result.more);
        setBusy(false);
      },
      (failure) => { if (active) { setError(failure); setBusy(false); } },
    );
    return () => { active = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query]);

  const loadMore = async () => {
    setBusy(true);
    try {
      const result = await fetchPage(items[items.length - 1].at);
      setPage((current) => (current.query === query ? { ...current, items: [...current.items, ...result.items] } : current));
      setMore(result.more);
    } catch (failure) {
      setError(failure);
    } finally {
      setBusy(false);
    }
  };

  const summary = page.query === query ? page.summary : null;
  const selected = people?.find((item) => item.username === person);
  const filtered = Object.entries(filters).some(([key, value]) => value !== EMPTY[key]) || Boolean(person);
  const areaCount = (key) => summary?.areas?.[key] ?? 0;
  const areaTotal = summary ? Object.values(summary.areas ?? {}).reduce((sum, value) => sum + value, 0) : undefined;
  const days = byDay(items);

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <p className="overline">Administração</p>
          <h1>Atividade das equipes</h1>
          <p>O que contadores, líderes e diretores fizeram no sistema. Escolha uma pessoa para ver só o histórico dela. Ações da administração ficam em Logs técnicos.</p>
        </div>
      </header>

      <div className="activity-layout">
        <People people={people} selected={person} onSelect={setPerson} loading={busy} />

        <Card flush className="activity-main">
          <div className="log-filters">
            <div className="log-filter-row">
              <div className="input-icon log-search">
                <Search size={18} aria-hidden="true" />
                <input className="input" type="search" maxLength={100} placeholder="Buscar por cliente, pessoa ou grupo"
                  aria-label="Buscar na atividade" value={filters.busca} onChange={(event) => set("busca", event.target.value)} />
              </div>
              <select className="select" aria-label="Período" value={filters.periodo} onChange={(event) => set("periodo", event.target.value)}>
                {PERIODS.map(([value, label]) => <option key={value || "tudo"} value={value}>{label}</option>)}
              </select>
              <select className="select" aria-label="Grupo" value={filters.grupo} onChange={(event) => set("grupo", event.target.value)}>
                <option value="">Todos os grupos</option>
                {(groups ?? []).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
              </select>
              {filtered && <Button size="sm" variant="ghost" icon={X} onClick={clear}>Limpar filtros</Button>}
            </div>
            <div className="chips" role="group" aria-label="Filtrar por assunto">
              <button type="button" className="chip" aria-pressed={!filters.assunto} onClick={() => set("assunto", "")}>
                Tudo{areaTotal !== undefined && <b> {number.format(areaTotal)}</b>}
              </button>
              {AREAS.filter(([key]) => areaCount(key) || filters.assunto === key).map(([key, label]) => (
                <button key={key} type="button" className="chip" aria-pressed={filters.assunto === key}
                  onClick={() => set("assunto", filters.assunto === key ? "" : key)}>
                  {label}{summary && <b> {number.format(areaCount(key))}</b>}
                </button>
              ))}
            </div>
          </div>

          {selected && (
            <div className="activity-person">
              <span className="avatar plum" aria-hidden="true">{initials(selected.name)}</span>
              <div className="grow">
                <strong>{displayName(selected.name)}</strong> <Badge tone={selected.role}>{ROLE_LABEL[selected.role]}</Badge>
                <div className="subtle">{selected.group} · <span className="mono">{selected.username}</span> · última ação {timeAgo(selected.last_at)}</div>
              </div>
              <Button size="sm" variant="ghost" icon={X} onClick={() => setPerson("")}>Ver todas as pessoas</Button>
            </div>
          )}

          {busy && items.length === 0 ? <div style={{ padding: 24 }}><LoadingCard lines={6} /></div>
            : error && items.length === 0 ? <Empty title="Não foi possível carregar a atividade">{error.message}</Empty>
              : items.length === 0 ? (
                <Empty title={filtered ? "Nada encontrado com esses filtros" : "Nenhuma atividade no período"}
                  action={filtered ? <Button size="sm" onClick={clear}>Limpar filtros</Button> : null}>
                  {filtered ? "Tente outra busca, outro assunto ou amplie o período."
                    : "Quando contadores, líderes e diretores usarem o sistema, as ações aparecem aqui."}
                </Empty>
              ) : (
                <div className="activity-days">
                  {days.map((day) => (
                    <Fragment key={day.key}>
                      <h3 className="activity-day">{day.label} <span>{day.items.length} {day.items.length === 1 ? "ação" : "ações"}</span></h3>
                      <ol className="timeline">
                        {day.items.map((event) => (
                          <li key={event.id}>
                            <span>
                              <time className="mono activity-time" dateTime={event.at} title={exact.format(new Date(event.at))}>
                                {timeFormat.format(new Date(event.at))}
                              </time>{" "}
                              {!person && (
                                <>
                                  <button type="button" className="link-button" title="Ver só as ações desta pessoa"
                                    onClick={() => setPerson(event.username)}>{displayName(event.actor)}</button>
                                  {" "}<Badge tone={event.role}>{ROLE_LABEL[event.role] ?? "Contador"}</Badge>{" "}
                                </>
                              )}
                              {actionText(event)}
                              {event.target && <> <strong className="activity-target">{event.target}</strong></>}
                              <span className="subtle"> · {event.group}</span>
                            </span>
                          </li>
                        ))}
                      </ol>
                    </Fragment>
                  ))}
                  <div className="card-foot spread">
                    <span className="subtle">
                      {number.format(items.length)} de {number.format(summary?.total ?? items.length)} {items.length === 1 ? "ação" : "ações"}
                    </span>
                    {more && <Button size="sm" icon={History} loading={busy} onClick={loadMore}>Carregar mais antigas</Button>}
                  </div>
                </div>
              )}
        </Card>
      </div>
    </div>
  );
}
