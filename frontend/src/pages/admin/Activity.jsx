// Log de atividade das equipes: só ações de contadores e líderes (a Gestão tem a própria auditoria).
import { useEffect, useState } from "react";
import { History, Search } from "lucide-react";
import { api } from "../../api.js";
import { Badge, Button, Card, Empty, Field, LoadingCard, displayName, timeAgo } from "../../components/ui.jsx";
import { useGroups } from "./shared.jsx";

export const ACTIONS = {
  "portfolio.self_assigned": "adicionou à carteira",
  "portfolio.self_released": "removeu da carteira",
  "portfolio_note.updated": "atualizou a anotação de",
  "notice.created": "publicou o aviso",
  "notice.archived": "arquivou o aviso",
  "request.created": "enviou a solicitação",
  "request.answered": "respondeu a solicitação",
  "request.declined": "recusou a solicitação",
  "account.password_changed": "trocou a própria senha",
  "notification_settings.updated": "ajustou os canais de notificação",
  "notification_preferences.updated": "ajustou as preferências de alerta",
  "balance.created": "criou a análise de balanço de",
  "balance.submitted": "enviou para análise com IA o balanço de",
  "balance.notes_edited": "editou as notas explicativas de",
  "balance.deleted": "excluiu a análise de balanço de",
  "suggestion.created": "enviou uma sugestão para o sistema",
  "suggestion.withdrawn": "excluiu uma sugestão ainda não analisada",
};

const exact = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short" });

export function ActivityItem({ event, full }) {
  return (
    <li>
      <span>
        <strong>{displayName(event.actor)}</strong>
        {full && <> <Badge tone={event.role}>{event.role === "lider" ? "Líder" : "Contador"}</Badge></>}
        {" "}{ACTIONS[event.action] ?? event.action}
        {event.target && <> <strong className="activity-target">{event.target}</strong></>}
        <span className="subtle"> · {event.group} · <time dateTime={event.at} title={exact.format(new Date(event.at))}>{full ? exact.format(new Date(event.at)) : timeAgo(event.at)}</time></span>
      </span>
    </li>
  );
}

export default function Activity() {
  const { groups } = useGroups();
  const [group, setGroup] = useState("");
  const [query, setQuery] = useState("");
  const [items, setItems] = useState(null);
  const [more, setMore] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const load = async (append) => {
    setBusy(true);
    setError(null);
    const params = new URLSearchParams({ limite: "100" });
    if (group) params.set("grupo", group);
    if (append && items?.length) params.set("antes", items[items.length - 1].at);
    try {
      const page = await api(`/api/gestao/atividade?${params}`);
      setItems((current) => (append ? [...(current ?? []), ...page.items] : page.items));
      setMore(page.more);
    } catch (failure) {
      setError(failure);
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => { load(false); }, [group]); // eslint-disable-line react-hooks/exhaustive-deps

  const needle = query.trim().toLowerCase();
  const visible = (items ?? []).filter((event) => !needle
    || `${event.actor} ${event.username} ${event.target ?? ""} ${ACTIONS[event.action] ?? event.action}`.toLowerCase().includes(needle));

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <p className="overline">Administração</p>
          <h1>Log de atividade</h1>
          <p>Tudo o que líderes e contadores fizeram no sistema, do mais recente ao mais antigo. Ações da administração não aparecem aqui.</p>
        </div>
      </header>

      <div className="row" style={{ alignItems: "flex-end" }}>
        <Field label="Grupo">
          <select className="select" value={group} onChange={(event) => setGroup(event.target.value)} style={{ minWidth: 220 }}>
            <option value="">Todos os grupos</option>
            {(groups ?? []).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
        </Field>
        <div className="input-icon" style={{ flex: 1, minWidth: 240 }}>
          <Search size={18} aria-hidden="true" />
          <input className="input" type="search" placeholder="Filtrar por pessoa, cliente ou ação" value={query}
            onChange={(event) => setQuery(event.target.value)} aria-label="Filtrar atividade" />
        </div>
      </div>

      {!items && busy ? <LoadingCard lines={8} /> : error ? (
        <Card><Empty title="Não foi possível carregar o log">{error.message}</Empty></Card>
      ) : (
        <Card>
          {visible.length === 0 ? (
            <Empty title={items?.length ? "Nada corresponde ao filtro" : "Nenhuma atividade registrada"}>
              {items?.length ? "Tente outro nome ou cliente." : "Quando líderes e contadores usarem o sistema, as ações aparecem aqui."}
            </Empty>
          ) : (
            <ol className="timeline">{visible.map((event) => <ActivityItem key={event.id} event={event} full />)}</ol>
          )}
          {more && (
            <div className="row" style={{ justifyContent: "center", marginTop: 8 }}>
              <Button icon={History} loading={busy} onClick={() => load(true)}>Carregar mais antigas</Button>
            </div>
          )}
        </Card>
      )}
    </div>
  );
}
