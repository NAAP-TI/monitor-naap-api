// Logs técnicos do administrador (GET /api/gestao/sistema/logs, migração 0038): entradas no sistema,
// envios de notificação e ações da administração. Atividade das equipes continua em Log de atividade.
import { useEffect, useState } from "react";
import { LogIn, Send, ShieldCheck } from "lucide-react";
import { api } from "../../api.js";
import { Badge, Button, Card, Empty, LoadingCard, displayName, formatDateTime, timeAgo } from "../../components/ui.jsx";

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

function initialTab() {
  const tab = new URLSearchParams(location.search).get("tipo");
  return TABS.some(([key]) => key === tab) ? tab : "acessos";
}

function Row({ kind, item }) {
  if (kind === "acessos") {
    const [label, tone] = OUTCOME[item.outcome] ?? [item.outcome ?? "—", "neutral"];
    return (
      <tr>
        <td className="nowrap" data-label="Quando"><span title={formatDateTime(item.at)}>{formatDateTime(item.at)}</span></td>
        <td className="primary-cell" data-label="Conta">
          <strong className="mono">{item.username ?? "—"}</strong>
          <span>{item.name ? displayName(item.name) : AREA[item.area]}</span>
        </td>
        <td data-label="Área">{AREA[item.area]}</td>
        <td data-label="Resultado"><Badge tone={tone}>{label}</Badge></td>
        <td data-label="Origem"><span className="mono">{item.ip ?? "—"}</span> <span className="subtle">{item.via === "tunel" ? "túnel" : "local"}</span></td>
      </tr>
    );
  }
  if (kind === "envios") {
    const [label, tone] = DELIVERY[item.status] ?? [item.status, "neutral"];
    return (
      <tr>
        <td className="nowrap" data-label="Quando">{formatDateTime(item.at)}</td>
        <td className="primary-cell" data-label="Notificação"><strong>{item.title}</strong><span>{item.name ? displayName(item.name) : item.username}</span></td>
        <td data-label="Canal">{CHANNEL[item.channel] ?? item.channel}</td>
        <td data-label="Situação"><Badge tone={tone}>{label}</Badge>{item.attempts > 1 && <span className="subtle"> {item.attempts} tentativas</span>}</td>
        <td data-label="Erro">{item.error ? <span className="mono job-error">{item.error}</span> : <span className="subtle">—</span>}</td>
      </tr>
    );
  }
  return (
    <tr>
      <td className="nowrap" data-label="Quando">{formatDateTime(item.at)}</td>
      <td className="primary-cell" data-label="Ação"><strong>{ACTIONS[item.action] ?? item.action}</strong><span className="mono">{item.action}</span></td>
      <td data-label="Quem">{item.actor ? displayName(item.actor) : "—"}</td>
      <td data-label="Alvo">{item.target ? displayName(item.target) : item.group ?? "—"}</td>
      <td data-label="Resultado">{item.outcome === "success" ? <Badge tone="success">Concluída</Badge> : <Badge tone="danger">{item.outcome === "denied" ? "Negada" : "Falhou"}</Badge>}</td>
    </tr>
  );
}

const HEADERS = {
  acessos: ["Quando", "Conta", "Área", "Resultado", "Origem"],
  envios: ["Quando", "Notificação", "Canal", "Situação", "Erro"],
  administracao: ["Quando", "Ação", "Quem", "Alvo", "Resultado"],
};

export default function SystemLogs() {
  const [tab, setTab] = useState(initialTab);
  // A página carregada guarda a aba de origem: ao trocar de aba, o render seguinte ainda tem os itens da aba
  // anterior (o efeito só limpa depois), e desenhar linhas de "envios" como "acessos" derrubava a tela.
  const [page, setPage] = useState({ kind: tab, items: [] });
  const items = page.kind === tab ? page.items : [];
  const [more, setMore] = useState(false);
  const [state, setState] = useState({ loading: true, error: null });

  const fetchPage = async (kind, before) => {
    const params = new URLSearchParams({ tipo: kind, limite: "50", ...(before ? { antes: before } : {}) });
    return api(`/api/gestao/sistema/logs?${params}`);
  };

  useEffect(() => {
    let active = true;
    setState({ loading: true, error: null });
    setPage({ kind: tab, items: [] });
    history.replaceState(null, "", tab === "acessos" ? "/gestao/logs" : `/gestao/logs?tipo=${tab}`);
    fetchPage(tab).then(
      (result) => { if (active) { setPage({ kind: tab, items: result.items }); setMore(result.more); setState({ loading: false, error: null }); } },
      (error) => active && setState({ loading: false, error }),
    );
    return () => { active = false; };
  }, [tab]);

  const loadMore = async () => {
    setState({ loading: true, error: null });
    try {
      const result = await fetchPage(tab, items[items.length - 1].at);
      setPage((current) => (current.kind === tab ? { kind: tab, items: [...current.items, ...result.items] } : current));
      setMore(result.more);
      setState({ loading: false, error: null });
    } catch (error) {
      setState({ loading: false, error });
    }
  };

  const current = TABS.find(([key]) => key === tab);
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
          <button key={key} type="button" aria-pressed={tab === key} onClick={() => setTab(key)}>
            <Icon size={15} aria-hidden="true" style={{ verticalAlign: "-2px", marginRight: 6 }} />{label}
          </button>
        ))}
      </div>
      {(state.loading || page.kind !== tab) && items.length === 0 ? <LoadingCard lines={6} /> : state.error && items.length === 0 ? (
        <Card><Empty title="Não foi possível carregar o log">{state.error.message}</Empty></Card>
      ) : items.length === 0 ? (
        <Card><Empty title="Nenhum registro ainda">
          {tab === "acessos" ? "As entradas passam a ser registradas a partir desta versão."
            : tab === "envios" ? "Nenhuma notificação foi para e-mail, Telegram, Slack ou WhatsApp até agora."
              : "Nenhuma ação da administração registrada."}
        </Empty></Card>
      ) : (
        <Card flush>
          <div className="table-wrap">
            <table className="table responsive log-table">
              <thead><tr>{HEADERS[tab].map((header) => <th key={header}>{header}</th>)}</tr></thead>
              <tbody>{items.map((item) => <Row key={item.id} kind={tab} item={item} />)}</tbody>
            </table>
          </div>
          <div className="card-foot spread">
            <span className="subtle">{items.length} {items.length === 1 ? "registro" : "registros"} · mais recente {timeAgo(items[0].at)}</span>
            {more && <Button size="sm" loading={state.loading} onClick={loadMore}>Carregar mais</Button>}
          </div>
        </Card>
      )}
    </div>
  );
}
