// Painel do cliente da carteira (migrações 0042 a 0044). Abre para todos os perfis com o cliente na carteira e
// mostra o que a pessoa tem liberado: situação fiscal (CAUC/Siconfi) e licitações em aberto, publicadas e atualizadas
// recentemente e contratos de uma prefeitura ou entidade, com filtros, ordenação e páginas. Junta o que o
// monitor do PNCP gravou com uma consulta ao PNCP feita na hora (sem gravar nem gerar alertas). A pessoa
// pode desligar os alertas de licitação só deste cliente.
import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowLeft, Bell, BellOff, CalendarClock, ShieldCheck, AlertTriangle, ExternalLink, FileSearch, Handshake, Landmark, RefreshCw, Search, X } from "lucide-react";
import { api } from "../api.js";
import { Link, useRouter } from "../router.jsx";
import { canUse, useProfile } from "../App.jsx";
import { CaucDetail, History, SiconfiDetail } from "./FiscalStatus.jsx";
import { BidRow, daysUntil } from "./BidAgenda.jsx";
import { Badge, Button, Card, Empty, LoadingCard, Metric, formatCnpj, number, timeAgo, useLoad, useToast } from "../components/ui.jsx";

const DAY = 86400000;
const PAGE = 15;
const fold = (text) => (text ?? "").normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
const stamp = (item) => new Date(item.updated_at ?? item.published_at ?? 0).getTime();
const SPHERES = { M: "Municipal", E: "Estadual", F: "Federal", D: "Distrital" };

export function clientPath(ibge, cnpj) {
  return `/carteira/cliente/${ibge}${cnpj ? `/${cnpj}` : ""}`;
}

// Gravado pelo monitor + consulta na hora: a consulta mais nova prevalece, sem duplicar.
function merge(stored, live) {
  const all = new Map(stored.map((item) => [`${item.kind}:${item.control}`, item]));
  for (const item of live) {
    const key = `${item.kind}:${item.control}`;
    const known = all.get(key);
    all.set(key, known ? { ...known, ...Object.fromEntries(Object.entries(item).filter(([, value]) => value !== null && value !== undefined)) } : item);
  }
  return [...all.values()];
}

// Opções de um filtro com a quantidade de cada valor, da mais frequente para a menos.
function options(items, pick) {
  const counts = new Map();
  for (const item of items) {
    const value = pick(item);
    if (value) counts.set(value, (counts.get(value) ?? 0) + 1);
  }
  return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}

const WINDOWS = [["", "Qualquer prazo"], ["7", "Até 7 dias"], ["30", "8 a 30 dias"], ["more", "Mais de 30 dias"]];
const SORTS = {
  open: [["deadline", "Prazo mais próximo"], ["value", "Maior valor"]],
  recent: [["recent", "Mais recentes"], ["value", "Maior valor"]],
  contracts: [["recent", "Mais recentes"], ["value", "Maior valor"]],
};

export default function ClientPanel() {
  const { path } = useRouter();
  const toast = useToast();
  const [, ibge, cnpj] = path.match(/^\/carteira\/cliente\/([0-9]{7})(?:\/([A-Z0-9]{14}))?\/?$/) ?? [];
  const query = `ibge=${ibge}${cnpj ? `&cnpj=${cnpj}` : ""}`;
  const stored = useLoad(() => (ibge ? api(`/api/carteira/cliente?${query}`) : Promise.reject(new Error("Endereço de cliente inválido."))), [query]);
  const [live, setLive] = useState({ loading: true });
  const [view, setView] = useState("open");
  const [filters, setFilters] = useState({ term: "", org: "", modality: "", status: "", window: "", local: true, sort: "" });
  const [shown, setShown] = useState(PAGE);
  const [muted, setMuted] = useState(null);
  const [saving, setSaving] = useState(false);
  const [section, setSection] = useState(null);
  const profile = useProfile();

  const refresh = useCallback(async () => {
    if (!ibge) return;
    setLive((current) => ({ ...current, loading: true }));
    try {
      const result = await api(`/api/carteira/cliente/pncp?${query}`);
      setLive({ ...result, at: new Date().toISOString() });
    } catch (failure) {
      setLive({ ok: false, message: failure.message, records: [] });
    }
  }, [ibge, query]);
  const bids = stored.data?.bids;
  useEffect(() => {
    if (bids) refresh(); else if (bids === false) setLive({ loading: false, records: [] });
  }, [refresh, bids]);
  useEffect(() => {
    if (stored.data) setSection((current) => current ?? (stored.data.bids ? "bids" : stored.data.fiscal ? "fiscal" : "none"));
  }, [stored.data]);
  useEffect(() => { setShown(PAGE); }, [view, filters]);
  useEffect(() => { if (stored.data) setMuted(stored.data.muted); }, [stored.data]);

  const data = stored.data;
  const records = useMemo(() => merge(data?.records ?? [], live.records ?? []), [data, live.records]);
  const now = Date.now();
  const lists = useMemo(() => ({
    open: records.filter((item) => item.kind === "compra" && item.deadline_at && new Date(item.deadline_at).getTime() > now),
    recent: records.filter((item) => item.kind === "compra" && stamp(item) > now - 30 * DAY),
    contracts: records.filter((item) => item.kind === "contrato" && stamp(item) > now - 60 * DAY),
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [records]);

  if (stored.loading && !data) return <div className="page"><LoadingCard lines={8} /></div>;
  if (stored.error && !data) {
    return (
      <div className="page">
        <Card><Empty title="Não foi possível abrir o cliente" action={<Link to="/carteira" className="btn secondary">Voltar à carteira</Link>}>{stored.error.message}</Empty></Card>
      </div>
    );
  }

  const client = data.client;
  // Alertas de licitação: quem tem Licitações ou alguma notificação de licitação liberada.
  const alertsAvailable = data.bids || ["notif-licitacao-nova", "notif-licitacao-alteracao", "notif-licitacao-prazo", "notif-contrato"].some((key) => canUse(profile, key));
  const name = client.entity ?? client.city ?? `IBGE ${client.ibge}`;
  // Por município, o PNCP traz também órgãos estaduais e federais sediados nele: por padrão ficam só os municipais.
  const mixed = !client.cnpj && records.some((item) => item.sphere && item.sphere !== "M");
  const local = (item) => !mixed || !filters.local || !item.sphere || item.sphere === "M";
  const base = lists[view].filter(local);
  const orgs = options(base, (item) => item.organization);
  const modalities = options(base, (item) => item.modality);
  const statuses = options(base, (item) => item.status);
  const sort = filters.sort || SORTS[view][0][0];
  const inWindow = (item) => {
    if (view !== "open" || !filters.window) return true;
    const days = daysUntil(item.deadline_at);
    return filters.window === "7" ? days <= 7 : filters.window === "30" ? days > 7 && days <= 30 : days > 30;
  };
  const items = base
    .filter((item) => (!filters.org || item.organization === filters.org) && (!filters.modality || item.modality === filters.modality)
      && (!filters.status || item.status === filters.status) && inWindow(item)
      && (!filters.term.trim() || fold(`${item.title} ${item.organization} ${item.modality}`).includes(fold(filters.term.trim()))))
    .sort(sort === "value" ? (a, b) => (Number(b.value) || 0) - (Number(a.value) || 0)
      : sort === "deadline" ? (a, b) => new Date(a.deadline_at) - new Date(b.deadline_at) : (a, b) => stamp(b) - stamp(a));
  const active = Boolean(filters.term || filters.org || filters.modality || filters.status || filters.window);
  const set = (key) => (event) => setFilters((current) => ({ ...current, [key]: event?.target ? event.target.value : event }));
  const clear = () => setFilters((current) => ({ ...current, term: "", org: "", modality: "", status: "", window: "", sort: "" }));
  const closing = lists.open.filter(local).filter((item) => daysUntil(item.deadline_at) <= 7).length;
  const count = (key) => lists[key].filter(local).length;

  const VIEWS = [
    ["open", "Propostas em aberto", "deadline", "Nenhuma licitação recebendo propostas agora."],
    ["recent", "Publicadas e atualizadas", "updated", "Nenhuma licitação publicada ou atualizada nos últimos 30 dias."],
    ["contracts", "Contratos", "published", client.cnpj || client.entities.length
      ? "Nenhum contrato publicado nos últimos 60 dias."
      : "Os contratos são acompanhados por entidade: cadastre as entidades do município para vê-los aqui."],
  ];
  const [, label, mode, empty] = VIEWS.find(([key]) => key === view);
  const source = live.loading ? "Buscando as informações mais recentes do PNCP…"
    : live.ok ? `Dados do PNCP, atualizados ${timeAgo(live.at)}. Publicações novas podem levar algumas horas para aparecer no portal.`
      : data.last_seen_at ? `Dados do PNCP coletados ${timeAgo(data.last_seen_at)}.` : "Dados do PNCP.";

  const toggleAlerts = async () => {
    setSaving(true);
    try {
      await api(`/api/carteira/cliente/alertas?${query}`, { method: "PUT", body: { enabled: Boolean(muted) } });
      setMuted(!muted);
      toast(muted ? `Alertas de licitação de ${name} ligados.` : `Alertas de licitação de ${name} desligados. O cliente continua na carteira.`);
    } catch (failure) {
      toast(failure.message, "error");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <p className="overline">
            <a href="/carteira" className="back-link" onClick={(event) => { if (history.length > 1) { event.preventDefault(); history.back(); } }}>
              <ArrowLeft size={14} aria-hidden="true" /> Voltar
            </a>
          </p>
          <h1>{name}</h1>
          <div className="row" style={{ gap: 8, marginTop: 6, flexWrap: "wrap" }}>
            {client.entity && client.city && <span className="subtle">{client.city}</span>}
            <span className="subtle mono">{client.cnpj ? formatCnpj(client.cnpj) : `IBGE ${client.ibge}`}</span>
            <Badge tone={client.cnpj ? "info" : client.whole ? "success" : "info"}>{client.cnpj ? "Entidade" : client.whole ? "Município inteiro" : `${number.format(client.entities.length)} ${client.entities.length === 1 ? "entidade acompanhada" : "entidades acompanhadas"}`}</Badge>
            {muted && <Badge tone="neutral"><BellOff size={12} aria-hidden="true" /> Alertas desligados</Badge>}
          </div>
        </div>
        <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
          {!alertsAvailable ? null : data.muted_by_city ? (
            <span className="subtle" style={{ fontSize: 13, maxWidth: 260 }}>Alertas desligados pela prefeitura. Para religar, abra a prefeitura.</span>
          ) : (
            <Button icon={muted ? Bell : BellOff} onClick={toggleAlerts} loading={saving}
              title={muted ? "Voltar a receber alertas de licitação deste cliente" : "Parar os alertas de licitação só deste cliente"}>
              {muted ? "Ligar alertas" : "Desligar alertas"}
            </Button>
          )}
          {section === "bids" && <Button icon={RefreshCw} onClick={refresh} loading={live.loading}>Atualizar</Button>}
        </div>
      </header>

      {[data.bids, data.fiscal].filter(Boolean).length > 1 && (
        <div className="segmented client-sections" role="tablist" aria-label="Informações do cliente">
          <button type="button" role="tab" aria-pressed={section === "bids"} aria-selected={section === "bids"} onClick={() => setSection("bids")}>
            <FileSearch size={16} aria-hidden="true" /> Licitações e contratos
          </button>
          <button type="button" role="tab" aria-pressed={section === "fiscal"} aria-selected={section === "fiscal"} onClick={() => setSection("fiscal")}>
            <Landmark size={16} aria-hidden="true" /> Situação fiscal
          </button>
        </div>
      )}

      {section === "fiscal" && <FiscalSection ibge={client.ibge} entity={Boolean(client.cnpj)} />}
      {section === "none" && (
        <Card>
          <Empty title="Nenhuma informação liberada para este cliente">
            A situação fiscal (CAUC) e as licitações não estão liberadas para o seu perfil. Peça à administração para liberar em Perfis e permissões.
          </Empty>
        </Card>
      )}

      {section === "bids" && <>
      <div className="client-metrics enter">
        <Metric icon={FileSearch} label="Propostas em aberto" value={number.format(count("open"))} onClick={() => setView("open")} />
        <Metric icon={CalendarClock} tone="gold" label="Prazos em 7 dias" value={number.format(closing)} hint="Fim do recebimento de propostas"
          onClick={() => { setView("open"); setFilters((current) => ({ ...current, window: "7" })); }} />
        <Metric icon={Landmark} tone="info" label="Publicadas ou atualizadas" value={number.format(count("recent"))} hint="Últimos 30 dias" onClick={() => setView("recent")} />
        <Metric icon={Handshake} tone="success" label="Contratos" value={number.format(count("contracts"))} hint="Últimos 60 dias" onClick={() => setView("contracts")} />
      </div>

      <Card flush className="bid-board">
        <div className="bid-board-head">
          <div className="segmented" role="group" aria-label="Lista">
            {VIEWS.map(([key, text]) => (
              <button key={key} type="button" aria-pressed={view === key} onClick={() => { setView(key); setFilters((current) => ({ ...current, status: "", window: "", sort: "" })); }}>
                {text} <span className="subtle">{number.format(count(key))}</span>
              </button>
            ))}
          </div>
          {mixed && (
            <div className="segmented" role="group" aria-label="Esfera dos órgãos">
              <button type="button" aria-pressed={filters.local} onClick={() => set("local")(true)}>Só órgãos municipais</button>
              <button type="button" aria-pressed={!filters.local} onClick={() => set("local")(false)}>Todos os órgãos</button>
            </div>
          )}
        </div>
        <div className="bid-filters">
          <div className="input-icon">
            <Search size={18} aria-hidden="true" />
            <input className="input" type="search" placeholder="Buscar no objeto" value={filters.term} onChange={set("term")} aria-label="Buscar no objeto" />
          </div>
          {orgs.length > 1 && (
            <select className="select" value={filters.org} onChange={set("org")} aria-label="Órgão">
              <option value="">Todos os órgãos ({number.format(orgs.length)})</option>
              {orgs.map(([value, total]) => <option key={value} value={value}>{value} ({total})</option>)}
            </select>
          )}
          {modalities.length > 1 && (
            <select className="select" value={filters.modality} onChange={set("modality")} aria-label="Modalidade">
              <option value="">Todas as modalidades</option>
              {modalities.map(([value, total]) => <option key={value} value={value}>{value} ({total})</option>)}
            </select>
          )}
          {view === "open" ? (
            <select className="select" value={filters.window} onChange={set("window")} aria-label="Prazo">
              {WINDOWS.map(([value, text]) => <option key={value} value={value}>{text}</option>)}
            </select>
          ) : view === "recent" && statuses.length > 1 && (
            <select className="select" value={filters.status} onChange={set("status")} aria-label="Situação">
              <option value="">Todas as situações</option>
              {statuses.map(([value, total]) => <option key={value} value={value}>{value} ({total})</option>)}
            </select>
          )}
          <select className="select" value={sort} onChange={set("sort")} aria-label="Ordenar">
            {SORTS[view].map(([value, text]) => <option key={value} value={value}>{text}</option>)}
          </select>
          {active && <Button size="sm" variant="ghost" icon={X} onClick={clear}>Limpar filtros</Button>}
        </div>
        <div className="bid-board-meta">
          <strong>{label}</strong>
          <span className="subtle">{items.length === base.length ? `${number.format(items.length)} no total` : `${number.format(items.length)} de ${number.format(base.length)}`} · {source}</span>
        </div>
        {live.loading && records.length === 0 ? <div style={{ padding: "var(--s5)" }}><LoadingCard lines={4} /></div>
          : items.length === 0 ? <Empty title={active ? "Nada encontrado com esses filtros" : "Lista vazia"} action={active ? <Button size="sm" onClick={clear}>Limpar filtros</Button> : null}>{active ? "Mude ou limpe os filtros." : empty}</Empty>
            : (
              <>
                <ul className="list">{items.slice(0, shown).map((item) => <BidRow key={`${item.kind}:${item.control}`} item={{ ...item, groups: mixed && item.sphere && item.sphere !== "M" ? [SPHERES[item.sphere] ?? item.sphere] : [] }} mode={mode} />)}</ul>
                {items.length > shown && (
                  <div className="bid-more">
                    <span className="subtle">Mostrando {number.format(shown)} de {number.format(items.length)}</span>
                    <Button size="sm" onClick={() => setShown((value) => value + PAGE)}>Mostrar mais {number.format(Math.min(PAGE, items.length - shown))}</Button>
                  </div>
                )}
              </>
            )}
        {client.cnpj && (
          <div className="bid-more">
            <span className="subtle">Precisa de um período ou modalidade específicos?</span>
            <Link to={`/licitacoes?cnpj=${client.cnpj}`} className="btn ghost sm"><ExternalLink size={16} aria-hidden="true" /> Busca avançada no PNCP</Link>
          </div>
        )}
      </Card>
      </>}

      {!client.cnpj && client.entities.length > 0 && (
        <Card title="Entidades do município" description="Abra uma entidade para ver só as licitações e os contratos dela.">
          <ul className="entity-list">
            {client.entities.map((entity) => (
              <li key={entity.cnpj}>
                <Landmark size={18} aria-hidden="true" className="subtle" />
                <div><Link to={clientPath(client.ibge, entity.cnpj)}><strong>{entity.name}</strong></Link><span className="subtle mono">{formatCnpj(entity.cnpj)}</span></div>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}

// Situação fiscal do município (CAUC e Siconfi), a partir da mesma consulta da página Situação fiscal.
function FiscalSection({ ibge, entity }) {
  const load = useLoad(() => api("/api/situacao-fiscal"));
  const [tab, setTab] = useState("cauc");
  if (load.loading && !load.data) return <LoadingCard lines={6} />;
  if (load.error && !load.data) return <Card><Empty title="Não foi possível carregar a situação fiscal">{load.error.message}</Empty></Card>;
  const city = load.data.municipalities.find((item) => item.code === ibge);
  const items = load.data.items ?? [];
  const cauc = load.data.sources?.cauc ?? {};
  if (!city) {
    return <Card><Empty title="Município fora da sua situação fiscal">A situação fiscal mostra os municípios da sua carteira. Abra a página Situação fiscal para ver os seus.</Empty></Card>;
  }
  return (
    <>
      <div className="client-metrics enter">
        <Metric icon={AlertTriangle} label="Exigências pendentes" value={city.searched_on ? number.format(city.counts.pendente) : "—"} hint="No CAUC" />
        <Metric icon={CalendarClock} tone="gold" label="Vencendo" value={city.searched_on ? number.format(city.counts.vencendo) : "—"} hint="Comprovações que vencem em até 15 dias" />
        <Metric icon={ShieldCheck} tone="success" label="Em dia" value={city.searched_on ? number.format(city.counts.regular) : "—"} />
        <Metric icon={Landmark} tone="info" label="Relatório do CAUC" value={city.searched_on ? city.searched_on.split("-").reverse().join("/") : "—"} hint={cauc.last_ok_at ? `Atualizado ${timeAgo(cauc.last_ok_at)}` : "Ainda não carregado"} />
      </div>
      <Card flush className="bid-board">
        <div className="bid-board-head">
          <div className="segmented" role="group" aria-label="Detalhes da situação fiscal">
            <button type="button" aria-pressed={tab === "cauc"} onClick={() => setTab("cauc")}>Exigências do CAUC</button>
            <button type="button" aria-pressed={tab === "history"} onClick={() => setTab("history")}>Mudanças <span className="subtle">{city.changes.length}</span></button>
            <button type="button" aria-pressed={tab === "siconfi"} onClick={() => setTab("siconfi")}>Entregas no Siconfi</button>
          </div>
        </div>
        <div className="bid-board-meta">
          <strong>{city.name}{city.uf ? `-${city.uf}` : ""}</strong>
          <span className="subtle">{entity ? "Situação do município ao qual a entidade pertence. " : ""}Dados públicos do Tesouro Nacional (CAUC e Siconfi).</span>
        </div>
        <div className="fiscal-body" style={{ paddingTop: "var(--s4)" }}>
          {tab === "cauc" && (city.searched_on ? <CaucDetail city={city} items={items} />
            : <p className="subtle">O relatório do CAUC ainda não trouxe este município.</p>)}
          {tab === "history" && <History changes={city.changes} items={items} />}
          {tab === "siconfi" && <SiconfiDetail years={city.siconfi} />}
        </div>
      </Card>
    </>
  );
}
