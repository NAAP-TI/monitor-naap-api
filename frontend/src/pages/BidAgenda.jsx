// Área do diretor financeiro: prazos, publicações e contratos de todos os clientes da empresa
// (todas as carteiras de todos os grupos), a partir do que o monitor do PNCP gravou.
import { useMemo, useState } from "react";
import { ExternalLink, ListChecks, Search } from "lucide-react";
import { api } from "../api.js";
import { Link } from "../router.jsx";
import { reviewPath } from "./BidReview.jsx";
import { Badge, Card, Empty, LoadingCard, money, number, timeAgo, useLoad } from "../components/ui.jsx";

const DAY = 86400000;
const dayMonth = new Intl.DateTimeFormat("pt-BR", { day: "2-digit", month: "short", timeZone: "America/Sao_Paulo" });
const hourMinute = new Intl.DateTimeFormat("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" });

const calendarDay = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" });

// Dias de calendário (horário de Brasília) entre hoje e a data: 0 = hoje, 1 = amanhã. Conta pela data,
// não por blocos de 24 horas (um prazo amanhã às 08:30 é "amanhã", mesmo faltando menos de um dia).
export function daysUntil(value) {
  return Math.round((Date.parse(calendarDay.format(new Date(value))) - Date.parse(calendarDay.format(new Date()))) / DAY);
}

function countdown(value) {
  const days = daysUntil(value);
  const time = hourMinute.format(new Date(value));
  if (days <= 0) return { text: `hoje, ${time}`, tone: "danger" };
  if (days === 1) return { text: `amanhã, ${time}`, tone: "danger" };
  return { text: `em ${days} dias`, tone: days <= 7 ? "warning" : "neutral" };
}

// Chip de data à esquerda: prazo de propostas (com contagem) ou data de publicação.
function DateChip({ item, mode }) {
  const value = mode === "deadline" ? item.deadline_at : mode === "updated" ? item.updated_at ?? item.published_at : item.published_at;
  if (!value) return <span className="bid-date"><b>—</b></span>;
  const [day, month] = dayMonth.format(new Date(value)).replace(".", "").split(" de ");
  const due = mode === "deadline" ? countdown(value) : null;
  return (
    <span className={`bid-date${due ? ` ${due.tone}` : ""}`} title={mode === "deadline" ? "Fim do recebimento de propostas" : mode === "updated" ? "Última atualização no PNCP" : "Publicação no PNCP"}>
      <b>{day}</b><small>{month}</small>
    </span>
  );
}

export function BidRow({ item, mode = "deadline" }) {
  const review = item.kind === "compra" ? reviewPath(item.control) : null;
  const due = mode === "deadline" && item.deadline_at ? countdown(item.deadline_at) : null;
  const where = [item.organization, item.city].filter(Boolean).join(" · ");
  return (
    <li className="list-item bid-row">
      <DateChip item={item} mode={mode} />
      <div className="grow">
        <strong className="clamp">{item.title}</strong>
        <div className="meta">{[where, item.kind === "contrato" ? item.supplier && `Fornecedor: ${item.supplier}` : item.modality].filter(Boolean).join(" · ")}</div>
        <div className="bid-tags">
          {due && <Badge tone={due.tone}>Propostas até {due.text}</Badge>}
          {mode === "published" && item.published_at && <span className="subtle">Publicada {timeAgo(item.published_at)}</span>}
          {mode === "updated" && (item.updated_at && item.published_at && item.updated_at.slice(0, 10) !== item.published_at.slice(0, 10)
            ? <span className="subtle">Atualizada {timeAgo(item.updated_at)}</span>
            : item.published_at && <span className="subtle">Publicada {timeAgo(item.published_at)}</span>)}
          {item.status && mode === "updated" && <Badge tone="neutral" plain>{item.status}</Badge>}
          {item.value !== null && item.value !== undefined && <span className="bid-value">{money.format(Number(item.value))}</span>}
          {(item.groups ?? []).map((group) => <Badge key={group} tone="neutral" plain>{group}</Badge>)}
        </div>
      </div>
      {review ? (
        <Link to={review} className="btn ghost sm" aria-label={`Pontos de atenção: ${item.title}`}><ListChecks size={16} aria-hidden="true" /> Ficha</Link>
      ) : item.link && (
        <a className="btn ghost sm" href={item.link} target="_blank" rel="noopener noreferrer" aria-label={`Abrir no PNCP: ${item.title}`}>PNCP <ExternalLink size={14} aria-hidden="true" /></a>
      )}
    </li>
  );
}

const VIEWS = [
  ["closing", "Prazos em aberto", "deadline", "Nenhuma licitação com prazo de proposta em aberto nos clientes da empresa."],
  ["recent", "Publicadas em 30 dias", "published", "Nenhuma licitação publicada nos últimos 30 dias pelos clientes da empresa."],
  ["contracts", "Contratos em 30 dias", "published", "Nenhum contrato publicado nos últimos 30 dias pelos clientes da empresa."],
];

const fold = (text) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

export default function BidAgenda() {
  const load = useLoad(() => api("/api/diretoria/panorama?itens=200"));
  const [view, setView] = useState("closing");
  const [group, setGroup] = useState("");
  const [query, setQuery] = useState("");
  const data = load.data;
  const groups = useMemo(() => [...new Set((data?.cities ?? []).flatMap((city) => city.groups))].sort(), [data]);
  const [, label, mode, empty] = VIEWS.find(([key]) => key === view);
  const items = (data?.[view] ?? []).filter((item) => (!group || item.groups.includes(group))
    && (!query.trim() || fold(`${item.title} ${item.organization ?? ""} ${item.city ?? ""}`).includes(fold(query.trim()))));

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <p className="overline">Diretoria financeira</p>
          <h1>Prazos e contratos</h1>
          <p>Licitações e contratos de todos os municípios e entidades atendidos pelos grupos, conforme o monitor do PNCP.</p>
        </div>
      </header>

      {load.loading && !data ? <LoadingCard lines={8} /> : load.error && !data ? (
        <Card><Empty title="Não foi possível carregar os prazos">{load.error.message}</Empty></Card>
      ) : (
        <>
          <div className="org-toolbar">
            <div className="segmented" role="group" aria-label="Lista">
              {VIEWS.map(([key, text]) => (
                <button key={key} type="button" aria-pressed={view === key} onClick={() => setView(key)}>
                  {text} <span className="subtle">{number.format(data[key].length)}</span>
                </button>
              ))}
            </div>
            <div className="input-icon" style={{ width: "min(300px, 100%)" }}>
              <Search size={18} aria-hidden="true" />
              <input className="input" type="search" placeholder="Buscar por objeto, órgão ou município" value={query} onChange={(event) => setQuery(event.target.value)} aria-label="Buscar" />
            </div>
            {groups.length > 1 && (
              <select className="select" value={group} onChange={(event) => setGroup(event.target.value)} aria-label="Grupo" style={{ width: "auto" }}>
                <option value="">Todos os grupos</option>
                {groups.map((name) => <option key={name} value={name}>{name}</option>)}
              </select>
            )}
          </div>
          <Card title={label} flush
            description={data.monitor.last_seen_at ? `Monitor do PNCP atualizado ${timeAgo(data.monitor.last_seen_at)}.` : "O monitor do PNCP ainda não gravou registros."}>
            {data.scope.municipalities === 0 ? (
              <Empty title="Nenhum cliente nas carteiras">As licitações aparecem aqui quando contadores e líderes cadastram prefeituras e entidades nas carteiras.</Empty>
            ) : items.length === 0 ? (
              <Empty title={query || group ? "Nada encontrado com esses filtros" : "Lista vazia"}>{query || group ? "Mude a busca ou o grupo." : empty}</Empty>
            ) : (
              <ul className="list">{items.map((item) => <BidRow key={`${item.kind}:${item.control}`} item={item} mode={mode} />)}</ul>
            )}
          </Card>
          {data[view].length >= 200 && <p className="subtle" style={{ fontSize: 13 }}>Mostrando os 200 primeiros. Use a consulta ao PNCP para ver além disso.</p>}
        </>
      )}
    </div>
  );
}
