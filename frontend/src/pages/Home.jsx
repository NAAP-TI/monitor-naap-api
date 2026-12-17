import {
  AlertTriangle, ArrowRight, BellRing, Briefcase, Building2, CalendarClock, FileSearch, Handshake, Inbox, Landmark, Megaphone,
  Network, Newspaper, Plus, Users, Wrench,
} from "lucide-react";
import { api } from "../api.js";
import { canUse, useProfile } from "../App.jsx";
import { Link, useRouter } from "../router.jsx";
import {
  Badge, Bars, Button, Card, Empty, LoadingCard, Metric, ROLE, displayName, formatDate, number, timeAgo, useLoad,
} from "../components/ui.jsx";
import { NoticeItem, activeSystem, isSystem } from "./Notices.jsx";
import { TOOL_LIST } from "./Tools.jsx";
import { ActivityItem } from "./admin/Activity.jsx";
import { BidRow } from "./BidAgenda.jsx";
import Console from "./admin/Console.jsx";
import { clientPath } from "./ClientPanel.jsx";

const today = () => new Date().toISOString().slice(0, 10);
const greeting = () => {
  const hour = new Date().getHours();
  return hour < 12 ? "Bom dia" : hour < 18 ? "Boa tarde" : "Boa noite";
};
const longDate = () => new Intl.DateTimeFormat("pt-BR", { weekday: "long", day: "numeric", month: "long" }).format(new Date());

function Hero({ overline, title, children, actions, className = "" }) {
  return (
    <section className={`hero ${className}`}>
      <p className="overline">{overline}</p>
      <h1>{title}</h1>
      {children && <p>{children}</p>}
      {actions && <div className="hero-actions">{actions}</div>}
    </section>
  );
}

// Só prazos de trabalho (licitações, entregas, serviços). Comunicados do sistema têm data própria e ficam fora.
function Deadlines({ notices }) {
  const upcoming = notices
    .filter((item) => item.due_on && item.due_on >= today() && !isSystem(item))
    .sort((a, b) => a.due_on.localeCompare(b.due_on))
    .slice(0, 5);
  return (
    <Card title="Próximos prazos" description="Datas limite dos avisos de trabalho da equipe." flush>
      {upcoming.length === 0 ? (
        <Empty title="Nenhum prazo à vista">Quando um aviso de licitação, prazo ou serviço tiver data limite, ele aparece aqui em ordem de urgência.</Empty>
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

function SystemNotices({ notices }) {
  const active = notices.filter(activeSystem).slice(0, 3);
  if (!active.length) return null;
  return (
    <Card title="Comunicados do sistema" description="Manutenções, novidades e atualizações publicadas pela administração." flush className="system-card"
      action={<Link to="/avisos" className="btn ghost sm">Mural <ArrowRight size={16} aria-hidden="true" /></Link>}>
      <div>{active.map((item) => <NoticeItem key={item.id} notice={item} />)}</div>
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
            <Link to={tool.href ?? `/ferramentas/${tool.key}`} className="list-item">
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
  const director = profile.role === "diretor";
  const bids = canUse(profile, "consulta-pncp");
  const requestsOn = canUse(profile, "solicitacoes");
  const data = useLoad(async () => {
    const [notices, requests, report] = await Promise.all([
      api("/api/avisos"), requestsOn ? api("/api/solicitacoes") : null, lead ? api("/api/perfil/equipe/relatorio") : null,
    ]);
    return { notices, requests, report };
  });
  const cities = profile.municipalities.length;
  const entities = profile.municipalities.reduce((sum, city) => sum + city.entities.length, 0);
  const pending = data.data?.requests?.received.filter((item) => item.status === "pending").length ?? 0;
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
              {bids
                ? <Link to="/licitacoes" className="btn highlight lg"><FileSearch size={18} aria-hidden="true" /> Consultar licitações</Link>
                : <Link to="/carteira" className="btn highlight lg"><Briefcase size={18} aria-hidden="true" /> Ver minha carteira</Link>}
              {(lead || bids) && <Link to={lead ? "/relatorios" : "/carteira"}>{lead ? "Abrir relatório da equipe" : "Ver minha carteira"}</Link>}
            </>
          )}
        >
          {lead
            ? `Você acompanha ${profile.group}. Veja a carga da equipe, os prazos e o que espera resposta.`
            : pending > 0
              ? `Você tem ${pending} ${pending === 1 ? "solicitação esperando" : "solicitações esperando"} sua resposta.`
              : cities === 0
                ? director
                  ? "Adicione à carteira as prefeituras e entidades que você acompanha para receber os alertas de licitações e contratos."
                  : "Sua carteira ainda está vazia. Adicione as prefeituras e entidades que você atende."
                : director
                  ? "Acompanhe as licitações, os prazos de propostas e os contratos das entidades da sua carteira."
                  : bids ? "Tudo em dia por aqui. Confira os avisos e as licitações dos seus clientes." : "Tudo em dia por aqui. Confira os avisos e a sua carteira."}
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
          {requestsOn && <Metric icon={Inbox} tone="gold" label="Solicitações pendentes" value={number.format(pending)} onClick={() => navigate("/solicitacoes")} />}
          <Metric icon={AlertTriangle} tone={urgent ? "gold" : "success"} label="Avisos críticos" value={number.format(urgent)} onClick={() => navigate("/avisos")} />
        </div>
      </div>

      {data.loading ? <div className="grid grid-main"><LoadingCard lines={5} /><LoadingCard lines={4} /></div> : data.error ? (
        <Card><Empty title="Não foi possível carregar o painel">{data.error.message}</Empty></Card>
      ) : (
        <div className="grid grid-main enter">
          <div className="grid">
            <SystemNotices notices={data.data.notices} />
            {lead && (
              <Card title="Carga por pessoa" description="Municípios atribuídos em cada carteira da equipe." action={<Link to="/equipe" className="btn ghost sm">Equipe</Link>}>
                {members.length === 0 ? <Empty title="Equipe sem pessoas ativas" /> : (
                  <Bars label="Municípios por pessoa" items={members.map((member) => ({ label: displayName(member.name), value: member.municipalities }))} />
                )}
              </Card>
            )}
            <RecentNotices notices={data.data.notices.filter((item) => !activeSystem(item))} />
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

// Visão da operação (grupos, pessoas e carteiras): a home do admin agora é a Central técnica (admin/Console.jsx).
export function AdminOverview() {
  const profile = useProfile();
  const { navigate } = useRouter();
  const data = useLoad(() => api("/api/gestao/visao-geral"));
  const groups = data.data?.groups ?? [];
  const total = (key) => groups.reduce((sum, group) => sum + group[key], 0);
  const unassigned = total("unassigned_people");
  const people = total("members");
  const clients = total("municipalities") + total("entities");

  return (
    <div className="page">
      <div>
        <Hero
          overline={`Visão da operação · ${longDate()}`}
          title="Grupos, pessoas e carteiras"
          actions={<>
            {people === 0
              ? <Link to="/gestao/mapa" className="btn highlight lg"><Network size={18} aria-hidden="true" /> Montar o Mapa de grupos</Link>
              : clients === 0
                ? <Link to="/gestao/estrutura" className="btn highlight lg"><Landmark size={18} aria-hidden="true" /> Cadastrar clientes</Link>
                : <Link to="/gestao/pessoas" className="btn highlight lg"><Users size={18} aria-hidden="true" /> Gerenciar pessoas</Link>}
            <Link to="/avisos">Publicar comunicado do sistema</Link>
          </>}
        >
          {!data.data ? null
            : groups.length === 0 ? "Nenhum grupo cadastrado ainda. Comece criando os grupos e as pessoas no Mapa de grupos."
              : people === 0 ? "Nenhum contador ou líder cadastrado ainda. Cadastre a equipe no Mapa de grupos."
                : clients === 0 ? "Nenhuma prefeitura ou entidade cadastrada ainda. Mapeie os clientes de cada grupo em Clientes."
                  : unassigned > 0
                    ? `${unassigned} ${unassigned === 1 ? "pessoa ainda não tem" : "pessoas ainda não têm"} carteira atribuída. Comece por elas.`
                    : "Todas as pessoas cadastradas têm carteira atribuída."}
        </Hero>
        <div className="metrics enter">
          <Metric icon={Building2} label="Grupos" value={number.format(groups.length)} onClick={() => navigate("/gestao/mapa")} />
          <Metric icon={Users} label="Pessoas ativas" value={number.format(people)} tone="info" onClick={() => navigate("/gestao/pessoas")} />
          <Metric icon={Landmark} label="Clientes cadastrados" value={number.format(clients)} hint={`${number.format(total("municipalities"))} municípios · ${number.format(total("entities"))} entidades`} onClick={() => navigate("/gestao/estrutura")} />
          <Metric icon={Megaphone} tone="gold" label="Avisos na semana" value={number.format(data.data?.notices_7d ?? 0)} onClick={() => navigate("/avisos")} />
        </div>
      </div>

      {data.loading ? <div className="grid grid-main"><LoadingCard lines={6} /><LoadingCard lines={6} /></div> : data.error ? (
        <Card><Empty title="Não foi possível carregar a visão geral">{data.error.message}</Empty></Card>
      ) : (
        <div className="grid grid-main enter">
          <Card title="Grupos de trabalho" description="Pessoas, carteiras e monitoramento por grupo." flush
            action={<Link to="/gestao/mapa" className="btn ghost sm">Mapa de grupos</Link>}>
            {groups.length === 0 ? (
              <Empty title="Nenhum grupo criado" action={<Link to="/gestao/mapa" className="btn primary"><Plus size={18} aria-hidden="true" /> Criar no Mapa de grupos</Link>}>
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
                        <td className="r" data-label="Sem carteira">{group.members === 0 ? <span className="subtle">—</span> : group.unassigned_people ? <Badge tone="warning">{group.unassigned_people}</Badge> : <Badge tone="success">0</Badge>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
          <div className="grid" style={{ alignContent: "start" }}>
            <Card title="Atividade das equipes" description="Últimas ações de líderes e contadores."
              action={data.data.recent_activity.length > 0 && <Link to="/gestao/atividade" className="btn ghost sm">Log completo <ArrowRight size={16} aria-hidden="true" /></Link>}>
              {data.data.recent_activity.length === 0 ? (
                <p className="muted">{people === 0 ? "Sem atividade: nenhum contador cadastrado ainda." : "Nenhuma ação de líderes ou contadores registrada ainda."}</p>
              ) : (
                <ol className="timeline">
                  {data.data.recent_activity.map((event) => <ActivityItem key={event.id} event={event} />)}
                </ol>
              )}
            </Card>
            <Card title="Atalhos" flush>
              <ul className="list">
                {[["/gestao/estrutura", "Cadastrar prefeitura ou entidade", Landmark], ["/ferramentas", "Ligar ou desligar ferramentas", Wrench], ["/avisos", "Publicar aviso para todos", BellRing], ["/gestao/administradores", "Revisar administradores", Briefcase]].map(([href, label, Icon]) => (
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

// Diretor financeiro: panorama das licitações de todos os clientes da empresa e da carteira própria.
function DirectorHome() {
  const profile = useProfile();
  const { navigate } = useRouter();
  const bids = canUse(profile, "consulta-pncp");
  const data = useLoad(async () => {
    const [panorama, notices] = await Promise.all([api("/api/diretoria/panorama"), api("/api/avisos")]);
    return { panorama, notices };
  });
  const panorama = data.data?.panorama;
  const scope = panorama?.scope;
  const kpis = panorama?.kpis;
  const plural = (count, one, many) => `${number.format(count)} ${count === 1 ? one : many}`;
  const value = (key) => (kpis ? number.format(kpis[key]) : "—");

  return (
    <div className="page">
      <div>
        <Hero
          className="director"
          overline={`Diretoria financeira · ${longDate()}`}
          title={`${greeting()}, ${displayName(profile.account).split(" ")[0]}.`}
          actions={<>
            <Link to="/diretoria/prazos" className="btn highlight lg"><CalendarClock size={18} aria-hidden="true" /> Prazos e contratos</Link>
            <Link to="/carteira">Minha carteira</Link>
            {bids && <Link to="/licitacoes">Consultar o PNCP</Link>}
          </>}
        >
          {!scope ? null
            : scope.municipalities === 0
              ? "Nenhum cliente nas carteiras dos grupos ainda. Quando contadores e líderes cadastrarem prefeituras e entidades, as licitações delas aparecem aqui e nos seus alertas. Para acompanhar outras, use Minha carteira."
              : `Licitações e contratos de ${plural(scope.municipalities, "município", "municípios")}${scope.entities ? ` e ${plural(scope.entities, "entidade", "entidades")}` : ""} (${[scope.groups ? `clientes de ${plural(scope.groups, "grupo", "grupos")}` : null, scope.own ? `${plural(scope.own, "cliente", "clientes")} da sua carteira` : null].filter(Boolean).join(" e ")}). ${panorama.monitor.last_seen_at ? `Monitor do PNCP atualizado ${timeAgo(panorama.monitor.last_seen_at)}.` : "O monitor do PNCP ainda não gravou registros."}`}
        </Hero>
        <div className="metrics enter">
          <Metric icon={CalendarClock} tone="gold" label="Prazos em 7 dias" value={value("closing_7d")} hint="Fim do recebimento de propostas" onClick={() => navigate("/diretoria/prazos")} />
          <Metric icon={FileSearch} label="Licitações abertas" value={value("open")} hint="Com prazo de proposta em aberto" onClick={() => navigate("/diretoria/prazos")} />
          <Metric icon={Newspaper} tone="info" label="Publicadas em 7 dias" value={value("published_7d")} onClick={() => navigate("/diretoria/prazos")} />
          <Metric icon={Handshake} tone="success" label="Contratos em 30 dias" value={value("contracts_30d")} onClick={() => navigate("/diretoria/prazos")} />
        </div>
      </div>

      {data.loading ? <div className="grid grid-main"><LoadingCard lines={6} /><LoadingCard lines={5} /></div> : data.error ? (
        <Card><Empty title="Não foi possível carregar o painel">{data.error.message}</Empty></Card>
      ) : (
        <div className="grid grid-main enter">
          <div className="grid" style={{ alignContent: "start" }}>
            <SystemNotices notices={data.data.notices} />
            <Card title="Prazos se encerrando" description="Licitações dos clientes da empresa com proposta em aberto." flush
              action={panorama.closing.length > 0 && <Link to="/diretoria/prazos" className="btn ghost sm">Todos <ArrowRight size={16} aria-hidden="true" /></Link>}>
              {panorama.closing.length === 0
                ? <Empty title="Nenhum prazo em aberto">{scope.municipalities === 0 ? "Ainda não há clientes nas carteiras dos grupos." : "Nenhuma licitação dos clientes da empresa está recebendo propostas agora."}</Empty>
                : <ul className="list">{panorama.closing.slice(0, 6).map((item) => <BidRow key={item.control} item={item} />)}</ul>}
            </Card>
            <Card title="Publicadas recentemente" description="Novas licitações dos últimos 30 dias." flush>
              {panorama.recent.length === 0
                ? <Empty title="Nenhuma publicação recente">Nenhuma licitação nova dos clientes da empresa nos últimos 30 dias.</Empty>
                : <ul className="list">{panorama.recent.slice(0, 6).map((item) => <BidRow key={item.control} item={item} mode="published" />)}</ul>}
            </Card>
          </div>
          <div className="grid" style={{ alignContent: "start" }}>
            <Card title="Municípios atendidos" description={bids ? "Clique no município para ver as licitações e os contratos dele." : "Licitações por município e grupo responsável."} flush>
              {panorama.cities.length === 0 ? <Empty title="Nenhum município nas carteiras" /> : (
                <div className="table-wrap">
                  <table className="table">
                    <thead><tr><th>Município</th><th className="r">Abertas</th><th className="r">30 dias</th></tr></thead>
                    <tbody>
                      {panorama.cities.slice(0, 12).map((city) => (
                        <tr key={city.code}>
                          <td className="primary-cell"><strong>{bids ? <Link to={clientPath(city.code)} className="client-link">{city.name}</Link> : city.name}</strong><span>{city.groups.join(", ")}{city.whole_city ? "" : ` · ${plural(city.entities, "entidade", "entidades")}`}</span></td>
                          <td className="r">{city.open ? <Badge tone="warning">{number.format(city.open)}</Badge> : <span className="subtle">0</span>}</td>
                          <td className="r">{number.format(city.purchases_30d)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              {panorama.cities.length > 12 && <p className="subtle" style={{ fontSize: 13, padding: "12px 20px" }}>E mais {number.format(panorama.cities.length - 12)} municípios.</p>}
            </Card>
            <Card title="Contratos recentes" description="Contratos publicados nos últimos 30 dias." flush>
              {panorama.contracts.length === 0
                ? <Empty title="Nenhum contrato recente">Nenhum contrato dos clientes da empresa nos últimos 30 dias.</Empty>
                : <ul className="list">{panorama.contracts.slice(0, 5).map((item) => <BidRow key={item.control} item={item} mode="published" />)}</ul>}
            </Card>
          </div>
        </div>
      )}
    </div>
  );
}

export default function Home() {
  const { role } = useProfile();
  return role === "admin" ? <Console /> : role === "diretor" ? <DirectorHome /> : <MemberHome />;
}
