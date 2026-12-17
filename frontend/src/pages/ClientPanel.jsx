// Painel do cliente da carteira (migração 0042): licitações em aberto, publicadas e atualizadas
// recentemente e contratos de uma prefeitura ou entidade. Junta o que o monitor do PNCP gravou com
// uma consulta ao PNCP feita na hora (sem gravar nem gerar alertas).
import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowLeft, CalendarClock, ExternalLink, FileSearch, Handshake, Landmark, RefreshCw, Search } from "lucide-react";
import { api } from "../api.js";
import { Link, useRouter } from "../router.jsx";
import { BidRow } from "./BidAgenda.jsx";
import { Badge, Button, Callout, Card, Empty, LoadingCard, Metric, formatCnpj, number, timeAgo, useLoad } from "../components/ui.jsx";

const DAY = 86400000;
const fold = (text) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
const stamp = (item) => new Date(item.updated_at ?? item.published_at ?? 0).getTime();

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

export default function ClientPanel() {
  const { path } = useRouter();
  const [, ibge, cnpj] = path.match(/^\/carteira\/cliente\/([0-9]{7})(?:\/([A-Z0-9]{14}))?\/?$/) ?? [];
  const query = `ibge=${ibge}${cnpj ? `&cnpj=${cnpj}` : ""}`;
  const stored = useLoad(() => (ibge ? api(`/api/carteira/cliente?${query}`) : Promise.reject(new Error("Endereço de cliente inválido."))), [query]);
  const [live, setLive] = useState({ loading: true });
  const [view, setView] = useState("open");
  const [term, setTerm] = useState("");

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
  useEffect(() => { refresh(); }, [refresh]);

  const data = stored.data;
  const records = useMemo(() => merge(data?.records ?? [], live.records ?? []), [data, live.records]);
  const now = Date.now();
  const lists = useMemo(() => ({
    open: records.filter((item) => item.kind === "compra" && item.deadline_at && new Date(item.deadline_at).getTime() > now)
      .sort((a, b) => new Date(a.deadline_at) - new Date(b.deadline_at)),
    recent: records.filter((item) => item.kind === "compra" && stamp(item) > now - 30 * DAY).sort((a, b) => stamp(b) - stamp(a)),
    contracts: records.filter((item) => item.kind === "contrato" && stamp(item) > now - 60 * DAY).sort((a, b) => stamp(b) - stamp(a)),
  }), [records, now]);

  if (stored.loading && !data) return <div className="page"><LoadingCard lines={8} /></div>;
  if (stored.error && !data) {
    return (
      <div className="page">
        <Card><Empty title="Não foi possível abrir o cliente" action={<Link to="/carteira" className="btn secondary">Voltar à carteira</Link>}>{stored.error.message}</Empty></Card>
      </div>
    );
  }

  const client = data.client;
  const name = client.entity ?? client.city ?? `IBGE ${client.ibge}`;
  const closing = lists.open.filter((item) => new Date(item.deadline_at).getTime() <= now + 7 * DAY).length;
  const VIEWS = [
    ["open", "Propostas em aberto", "deadline", "Nenhuma licitação recebendo propostas agora."],
    ["recent", "Publicadas e atualizadas", "updated", "Nenhuma licitação publicada ou atualizada nos últimos 30 dias."],
    ["contracts", "Contratos", "published", client.cnpj || client.entities.length
      ? "Nenhum contrato publicado nos últimos 60 dias."
      : "Os contratos são acompanhados por entidade: cadastre as entidades do município para vê-los aqui."],
  ];
  const [, label, mode, empty] = VIEWS.find(([key]) => key === view);
  const items = lists[view].filter((item) => !term.trim() || fold(`${item.title} ${item.organization ?? ""} ${item.modality ?? ""}`).includes(fold(term.trim())));
  const source = [
    data.monitored ? (data.last_seen_at ? `Monitor do PNCP atualizado ${timeAgo(data.last_seen_at)}` : "Monitor do PNCP ainda sem registros")
      : "Este cliente ainda não entra no monitor (ninguém que o acompanha tem alertas de licitação ligados)",
    live.loading ? "consultando o PNCP agora…" : live.ok ? `PNCP consultado ${timeAgo(live.at)}` : null,
  ].filter(Boolean).join(" · ");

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
          </div>
        </div>
        <Button icon={RefreshCw} onClick={refresh} loading={live.loading}>Consultar o PNCP agora</Button>
      </header>

      {!live.loading && live.ok === false && (
        <Callout tone="warning">Não foi possível consultar o PNCP agora ({String(live.message ?? "sem resposta").replace(/\.$/, "")}). Abaixo está o que o monitor já tinha gravado.</Callout>
      )}
      {live.ok && live.partial && <Callout tone="warning">O PNCP respondeu só parte da consulta. Tente de novo em alguns minutos para completar a lista.</Callout>}

      <div className="client-metrics enter">
        <Metric icon={FileSearch} label="Propostas em aberto" value={number.format(lists.open.length)} onClick={() => setView("open")} />
        <Metric icon={CalendarClock} tone="gold" label="Prazos em 7 dias" value={number.format(closing)} hint="Fim do recebimento de propostas" onClick={() => setView("open")} />
        <Metric icon={Landmark} tone="info" label="Publicadas ou atualizadas" value={number.format(lists.recent.length)} hint="Últimos 30 dias" onClick={() => setView("recent")} />
        <Metric icon={Handshake} tone="success" label="Contratos" value={number.format(lists.contracts.length)} hint="Últimos 60 dias" onClick={() => setView("contracts")} />
      </div>

      <div className="org-toolbar">
        <div className="segmented" role="group" aria-label="Lista">
          {VIEWS.map(([key, text]) => (
            <button key={key} type="button" aria-pressed={view === key} onClick={() => setView(key)}>
              {text} <span className="subtle">{number.format(lists[key].length)}</span>
            </button>
          ))}
        </div>
        <div className="input-icon" style={{ width: "min(300px, 100%)" }}>
          <Search size={18} aria-hidden="true" />
          <input className="input" type="search" placeholder="Buscar por objeto, órgão ou modalidade" value={term} onChange={(event) => setTerm(event.target.value)} aria-label="Buscar" />
        </div>
      </div>

      <Card title={label} description={source} flush
        action={client.cnpj ? <Link to={`/licitacoes?cnpj=${client.cnpj}`} className="btn ghost sm"><ExternalLink size={16} aria-hidden="true" /> Busca avançada</Link> : null}>
        {live.loading && records.length === 0 ? <div style={{ padding: "var(--s5)" }}><LoadingCard lines={4} /></div>
          : items.length === 0 ? <Empty title={term ? "Nada encontrado com essa busca" : "Lista vazia"}>{term ? "Mude o termo buscado." : empty}</Empty>
            : <ul className="list">{items.map((item) => <BidRow key={`${item.kind}:${item.control}`} item={item} mode={mode} />)}</ul>}
      </Card>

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
