import {
  AlertTriangle, ArrowRight, BellRing, Briefcase, Building2, CalendarClock, FileSearch, Inbox, Landmark, Megaphone,
  Plus, Users, Wrench,
} from "lucide-react";
import { api } from "../api.js";
import { useProfile } from "../App.jsx";
import { Link, useRouter } from "../router.jsx";
import {
  Badge, Bars, Button, Card, Empty, LoadingCard, Metric, ROLE, displayName, formatDate, number, timeAgo, useLoad,
} from "../components/ui.jsx";
import { NoticeItem } from "./Notices.jsx";
import { TOOL_LIST } from "./Tools.jsx";

const today = () => new Date().toISOString().slice(0, 10);
const greeting = () => {
  const hour = new Date().getHours();
  return hour < 12 ? "Bom dia" : hour < 18 ? "Boa tarde" : "Boa noite";
};
const longDate = () => new Intl.DateTimeFormat("pt-BR", { weekday: "long", day: "numeric", month: "long" }).format(new Date());

function Hero({ overline, title, children, actions }) {
  return (
    <section className="hero">
      <p className="overline">{overline}</p>
      <h1>{title}</h1>
      {children && <p>{children}</p>}
      {actions && <div className="hero-actions">{actions}</div>}
    </section>
  );
}

function Deadlines({ notices }) {
  const upcoming = notices
    .filter((item) => item.due_on && item.due_on >= today())
    .sort((a, b) => a.due_on.localeCompare(b.due_on))
    .slice(0, 5);
  return (
    <Card title="Próximos prazos" description="Datas informadas nos avisos da equipe." flush>
      {upcoming.length === 0 ? (
        <Empty title="Nenhum prazo à vista">Quando um aviso tiver data limite, ele aparece aqui em ordem de urgência.</Empty>
      ) : (
        <ul className="list">
          {upcoming.map((item) => {
            const days = Math.round((new Date(item.due_on + "T12:00:00") - new Date(today() + "T12:00:00")) / 86400000);
            return (
              <li className="list-item" key={item.id}>
                <span className={`metric-icon ${days <= 3 ? "gold" : ""}`}><CalendarClock size={18} aria-hidden="true" /></span>
                <div className="grow">
                  <strong>{item.title}</strong>
                  <div className="meta">{[item.client, formatDate(item.due_on)].filter(Boolean).join(" · ")}</div>
                </div>
                <Badge tone={days <= 3 ? "warning" : "neutral"}>{days === 0 ? "Hoje" : days === 1 ? "Amanhã" : `${days} dias`}</Badge>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}

function RecentNotices({ notices }) {
  return (
    <Card
      title="Avisos recentes"
      description="Licitações, prazos e serviços publicados para o seu grupo."
      action={<Link to="/avisos" className="btn ghost sm">Ver todos <ArrowRight size={16} aria-hidden="true" /></Link>}
      flush
    >
      {notices.length === 0 ? (
        <Empty title="Sem avisos por enquanto" action={<Link to="/avisos" className="btn secondary"><Plus size={18} aria-hidden="true" /> Publicar aviso</Link>}>
          Publique novas licitações dos seus clientes, prazos e instabilidades de sistemas para todo o grupo.
        </Empty>
      ) : (
        <div>{notices.slice(0, 4).map((item) => <NoticeItem key={item.id} notice={item} compact />)}</div>
      )}
    </Card>
  );
}

function ToolShortcuts() {
  const tools = useLoad(() => api("/api/ferramentas"));
  const enabled = TOOL_LIST.filter((tool) => tools.data?.[tool.key]).slice(0, 4);
  return (
    <Card title="Ferramentas" description="Atalhos para as rotinas mais usadas." action={<Link to="/ferramentas" className="btn ghost sm">Todas</Link>} flush>
      <ul className="list">
        {enabled.map((tool) => (
          <li key={tool.key}>
            <Link to={`/ferramentas/${tool.key}`} className="list-item">
              <span className="metric-icon"><tool.icon size={18} aria-hidden="true" /></span>
              <div className="grow"><strong>{tool.name}</strong><div className="meta">{tool.summary}</div></div>
              <ArrowRight size={16} aria-hidden="true" className="subtle" />
            </Link>
          </li>
        ))}
      </ul>
    </Card>
  );
}

function MemberHome() {
  const profile = useProfile();
  const { navigate } = useRouter();
  const lead = profile.role === "lider";
  const data = useLoad(async () => {
    const [notices, requests, report] = await Promise.all([
      api("/api/avisos"), api("/api/solicitacoes"), lead ? api("/api/perfil/equipe/relatorio") : null,
    ]);
    return { notices, requests, report };
  });
  const cities = profile.municipalities.length;
  const entities = profile.municipalities.reduce((sum, city) => sum + city.entities.length, 0);
  const pending = data.data?.requests.received.filter((item) => item.status === "pending").length ?? 0;
  const urgent = data.data?.notices.filter((item) => item.severity === "critico").length ?? 0;
  const members = data.data?.report?.members ?? [];
  const groupClients = members.reduce((sum, member) => sum + member.municipalities, 0);

  return (
    <div className="page">
      <div>
        <Hero
          overline={`${ROLE[profile.role].label} · ${longDate()}`}
          title={`${greeting()}, ${displayName(profile.account).split(" ")[0]}.`}
          actions={cities === 0 && !lead ? (
            <button type="button" className="btn highlight lg" onClick={() => navigate("/carteira?novo=1")}><Plus size={18} aria-hidden="true" /> Adicionar primeiro cliente</button>
          ) : (
            <>
              <Link to="/licitacoes" className="btn highlight lg"><FileSearch size={18} aria-hidden="true" /> Consultar licitações</Link>
              <Link to={lead ? "/relatorios" : "/carteira"}>{lead ? "Abrir relatório da equipe" : "Ver minha carteira"}</Link>
            </>
          )}
        >
          {lead
            ? `Você acompanha ${profile.group}. Veja a carga da equipe, os prazos e o que espera resposta.`
            : pending > 0
              ? `Você tem ${pending} ${pending === 1 ? "solicitação esperando" : "solicitações esperando"} sua resposta.`
              : "Tudo em dia por aqui. Confira os avisos e as licitações dos seus clientes."}
        </Hero>
        <div className="metrics enter">
          {lead ? (
            <>
              <Metric icon={Users} label="Pessoas na equipe" value={number.format(members.length)} onClick={() => navigate("/equipe")} />
              <Metric icon={Landmark} label="Municípios atendidos" value={number.format(groupClients)} hint="Somando todas as carteiras" onClick={() => navigate("/equipe")} />
            </>
          ) : (
            <>
              <Metric icon={Landmark} label="Municípios na carteira" value={number.format(cities)} onClick={() => navigate("/carteira")} />
              <Metric icon={Building2} label="Entidades" value={number.format(entities)} tone="info" onClick={() => navigate("/carteira")} />
            </>
          )}
          <Metric icon={Inbox} tone="gold" label="Solicitações pendentes" value={number.format(pending)} onClick={() => navigate("/solicitacoes")} />
          <Metric icon={AlertTriangle} tone={urgent ? "gold" : "success"} label="Avisos críticos" value={number.format(urgent)} onClick={() => navigate("/avisos")} />
        </div>
      </div>

      {data.loading ? <div className="grid grid-main"><LoadingCard lines={5} /><LoadingCard lines={4} /></div> : data.error ? (
        <Card><Empty title="Não foi possível carregar o painel">{data.error.message}</Empty></Card>
      ) : (
        <div className="grid grid-main enter">
          <div className="grid">
            {lead && (
              <Card title="Carga por pessoa" description="Municípios atribuídos em cada carteira da equipe." action={<Link to="/equipe" className="btn ghost sm">Equipe</Link>}>
                {members.length === 0 ? <Empty title="Equipe sem pessoas ativas" /> : (
                  <Bars label="Municípios por pessoa" items={members.map((member) => ({ label: displayName(member.name), value: member.municipalities }))} />
                )}
              </Card>
            )}
            <RecentNotices notices={data.data.notices} />
          </div>
          <div className="grid" style={{ alignContent: "start" }}>
            <Deadlines notices={data.data.notices} />
            <ToolShortcuts />
          </div>
        </div>
      )}
    </div>
  );
}

const ACTIONS = {
  "group.created": "criou um grupo", "account.created": "cadastrou uma pessoa", "account.disabled": "desativou uma conta",
  "assignment.created": "atribuiu um cliente", "assignment.revoked": "revogou um cliente", "notice.created": "publicou um aviso",
  "notice.archived": "arquivou um aviso", "request.created": "enviou uma solicitação", "request.answered": "respondeu uma solicitação",
  "request.declined": "recusou uma solicitação", "portfolio.self_assigned": "adicionou um cliente à carteira",
  "portfolio.self_released": "removeu um cliente da carteira", "portfolio_note.updated": "atualizou uma anotação",
  "team_lead.granted": "definiu uma liderança", "team_lead.revoked": "removeu uma liderança", "tool.enabled": "ativou uma ferramenta",
  "tool.disabled": "desativou uma ferramenta", "municipality.created": "cadastrou um município", "entity.created": "cadastrou uma entidade", "administrator.created": "cadastrou um administrador", "administrator.revoked": "revogou um administrador",
};

function actorName(actor) {
  if (!actor || actor.startsWith("local-operator")) return "Operação";
  if (actor.startsWith("general-admin")) return "Administração";
  return displayName(actor);
}

function AdminHome() {
  const profile = useProfile();
  const { navigate } = useRouter();
  const data = useLoad(() => api("/api/gestao/visao-geral"));
  const groups = data.data?.groups ?? [];
  const total = (key) => groups.reduce((sum, group) => sum + group[key], 0);
  const unassigned = total("unassigned_people");

  return (
    <div className="page">
      <div>
        <Hero
          overline={`Administração geral · ${longDate()}`}
          title={`${greeting()}, ${displayName(profile.account).split(" ")[0]}.`}
          actions={<>
            <Link to="/gestao/pessoas" className="btn highlight lg"><Users size={18} aria-hidden="true" /> Gerenciar pessoas</Link>
            <Link to="/avisos">Publicar aviso geral</Link>
          </>}
        >
          {unassigned > 0
            ? `${unassigned} ${unassigned === 1 ? "pessoa ainda não tem" : "pessoas ainda não têm"} carteira atribuída. Comece por elas.`
            : "Toda a equipe está com carteira atribuída. Acompanhe os grupos e a atividade recente."}
        </Hero>
        <div className="metrics enter">
          <Metric icon={Building2} label="Grupos" value={number.format(groups.length)} onClick={() => navigate("/gestao/estrutura")} />
          <Metric icon={Users} label="Pessoas ativas" value={number.format(total("members"))} tone="info" onClick={() => navigate("/gestao/pessoas")} />
          <Metric icon={Landmark} label="Clientes cadastrados" value={number.format(total("municipalities") + total("entities"))} hint={`${number.format(total("municipalities"))} municípios · ${number.format(total("entities"))} entidades`} onClick={() => navigate("/gestao/estrutura")} />
          <Metric icon={Megaphone} tone="gold" label="Avisos na semana" value={number.format(data.data?.notices_7d ?? 0)} onClick={() => navigate("/avisos")} />
        </div>
      </div>

      {data.loading ? <div className="grid grid-main"><LoadingCard lines={6} /><LoadingCard lines={6} /></div> : data.error ? (
        <Card><Empty title="Não foi possível carregar a visão geral">{data.error.message}</Empty></Card>
      ) : (
        <div className="grid grid-main enter">
          <Card title="Grupos de trabalho" description="Pessoas, carteiras e monitoramento por grupo." flush
            action={<Link to="/gestao/estrutura" className="btn ghost sm">Gerenciar</Link>}>
            {groups.length === 0 ? (
              <Empty title="Nenhum grupo criado" action={<Link to="/gestao/estrutura" className="btn primary"><Plus size={18} aria-hidden="true" /> Criar grupo</Link>}>
                Grupos organizam as equipes de contadores e suas carteiras de clientes.
              </Empty>
            ) : (
              <div className="table-wrap">
                <table className="table responsive">
                  <thead><tr><th>Grupo</th><th className="r">Pessoas</th><th className="r">Municípios</th><th className="r">Entidades</th><th className="r">Sem carteira</th></tr></thead>
                  <tbody>
                    {groups.map((group) => (
                      <tr key={group.id} className="clickable" onClick={() => navigate(`/gestao/pessoas?grupo=${group.id}`)}>
                        <td className="primary-cell"><strong>{group.name}</strong><span>{group.leads ? `${group.leads} ${group.leads === 1 ? "líder" : "líderes"}` : "Sem liderança definida"}</span></td>
                        <td className="r" data-label="Pessoas">{number.format(group.members)}</td>
                        <td className="r" data-label="Municípios">{number.format(group.municipalities)}</td>
                        <td className="r" data-label="Entidades">{number.format(group.entities)}</td>
                        <td className="r" data-label="Sem carteira">{group.unassigned_people ? <Badge tone="warning">{group.unassigned_people}</Badge> : <Badge tone="success">0</Badge>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
          <div className="grid" style={{ alignContent: "start" }}>
            <Card title="Atividade recente" description="Últimas ações registradas na auditoria.">
              {data.data.recent_activity.length === 0 ? <p className="muted">Nada registrado ainda.</p> : (
                <ol className="timeline">
                  {data.data.recent_activity.map((event, index) => (
                    <li key={index}>
                      <span>
                        <strong>{actorName(event.actor)}</strong> {ACTIONS[event.action] ?? event.action}
                        <span className="subtle"> · {event.group} · {timeAgo(event.at)}</span>
                      </span>
                    </li>
                  ))}
                </ol>
              )}
            </Card>
            <Card title="Atalhos" flush>
              <ul className="list">
                {[["/gestao/estrutura", "Cadastrar município ou entidade", Landmark], ["/ferramentas", "Ligar ou desligar ferramentas", Wrench], ["/avisos", "Publicar aviso para todos", BellRing], ["/gestao/administradores", "Revisar administradores", Briefcase]].map(([href, label, Icon]) => (
                  <li key={href}><Link to={href} className="list-item"><span className="metric-icon"><Icon size={18} aria-hidden="true" /></span><span className="grow"><strong>{label}</strong></span><ArrowRight size={16} aria-hidden="true" className="subtle" /></Link></li>
                ))}
              </ul>
            </Card>
          </div>
        </div>
      )}
    </div>
  );
}

export default function Home() {
  return useProfile().role === "admin" ? <AdminHome /> : <MemberHome />;
}
