import React, { useState } from "react";
import { opportunities, profiles } from "./fixtures.js";

export const titles = {
  acessos: ["Pessoas e acessos", "Filtre as contas e abra uma pessoa para conferir suas concessões."],
  equipe: ["Minha equipe", "Contadores vinculados à sua liderança no cenário de demonstração."],
  grupos: ["Grupos", "Organize equipes e visualize seus integrantes."],
  clientes: ["Municípios e entidades", "Consulte os clientes disponíveis para este perfil."],
  carteiras: ["Carteiras da equipe", "Consulte os clientes disponíveis para este perfil."],
  licitacoes: ["Consulta de licitações", "Publicações fictícias para testar busca e leitura de detalhes."],
  agenda: ["Agenda de prazos", "Prazos ordenados por data para os clientes deste painel."],
};

export const initials = (name) => name.split(" ").filter(Boolean).slice(0, 2).map((part) => part[0]).join("");
export const normalize = (value) => value.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase("pt-BR");
export const money = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const dates = new Intl.DateTimeFormat("pt-BR", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" });
export const date = (value) => dates.format(new Date(value + "T00:00:00Z"));

export function menuItems(role) {
  return profiles[role].menu.flatMap(([, items]) => items);
}

export function grantCovers(granted, client) {
  return granted.id === client.id || (granted.type === "Município" &&
    granted.group === client.group && normalize(granted.city) === normalize(client.city));
}

export function scope(role, model) {
  const people = role === "admin" ? model.people : role === "lider"
    ? model.people.filter((person) => person.group === "litoral" && person.leader === "helena")
    : model.people.filter(({ id }) => id === "marina");
  const active = new Set(people.filter(({ active: enabled }) => enabled).map(({ id }) => id));
  const grants = model.grants.filter(({ person }) => active.has(person));
  const registered = new Map(model.clients.map((client) => [client.id, client]));
  const granted = grants.map(({ client }) => registered.get(client)).filter(Boolean);
  const clients = role === "admin" ? model.clients : model.clients.filter((client) => granted.some((entry) => grantCovers(entry, client)));
  const allowed = new Set(clients.map(({ id }) => id));
  return { people, clients, grants, opportunities: opportunities.filter(({ client }) => allowed.has(client)) };
}

export function Icon({ children }) {
  return <span className="nav-icon" aria-hidden="true">{children}</span>;
}

export function Badge({ children, tone = "" }) {
  return <span className={"badge " + tone}>{children}</span>;
}

export function Button({ children, onClick, variant = "", className, ...props }) {
  return <button type="button" className={className || ("button " + variant)} onClick={onClick} {...props}>{children}</button>;
}

export function PageLink({ role, to, children, button = false }) {
  return <a className={button ? "button" : "text-link"} href={"#" + role + "/" + to}>{children}</a>;
}

function Panel({ title, description, action, children, highlight = false }) {
  return <section className={highlight ? "panel highlight" : "panel"}>
    <header className="panel-title"><div><h2>{title}</h2>{description && <p>{description}</p>}</div>{action}</header>
    {children}
  </section>;
}

function SectionTitle({ title, description, action }) {
  return <header className="section-title"><div><h1>{title}</h1><p>{description}</p></div>{action}</header>;
}

function Metrics({ rows }) {
  return <section className="metrics" aria-label="Indicadores">
    {rows.map(([label, value, detail, symbol]) => <article key={label} className="metric">
      <span className="metric-top"><Icon>{symbol}</Icon>{label}</span><strong>{value}</strong><p>{detail}</p>
    </article>)}
  </section>;
}

function Distribution({ rows }) {
  const max = Math.max(1, ...rows.map(({ count }) => count));
  return <div className="distribution">{rows.map(({ id, name, count }) => <div key={id} className="distribution-row">
    <span>{name}</span><progress max={max} value={count} aria-label={name} /><strong>{count}</strong>
  </div>)}</div>;
}

function Agenda({ items, model, open, showStatus = false }) {
  if (!items.length) return <p className="empty">Nenhum prazo nesta carteira.</p>;
  return <ul className="agenda">{items.map((item) => {
    const formatted = date(item.deadline);
    const month = formatted.match(/\d+ de (\S+)/)?.[1].replace(".", "");
    const done = model.reviewed.includes(item.id);
    return <li key={item.id}><time className="fecha" dateTime={item.deadline} aria-label={formatted}>
      <strong>{item.deadline.slice(-2)}</strong><small>{month}</small></time>
      <div><Button className="list-link" onClick={() => open("opportunity", item.id)}>{item.title}</Button>
        <span className="meta">{model.clients.find(({ id }) => id === item.client)?.name} · {item.type}</span></div>
      {showStatus && <Badge tone={done ? "active" : "attention"}>{done ? "Revisado" : "A revisar"}</Badge>}
    </li>;
  })}</ul>;
}

function ClientCards({ clients, groupName, open, assignmentNames }) {
  if (!clients.length) return <p className="empty">Nenhum cliente nesta carteira.</p>;
  return <div className="directory-grid">{clients.map((client) => <article key={client.id} className="directory-card">
    <Badge>{client.type}</Badge><h3>{client.name}</h3><p>{groupName(client.group)}{assignmentNames && " · " + client.city}</p>
    {assignmentNames && <p>{assignmentNames(client.id) || "Sem concessão ativa"}</p>}
    <Button variant="secondary" onClick={() => open("client", client.id)}>Ver cliente</Button>
  </article>)}</div>;
}

function PersonCards({ people, grantsFor, open }) {
  return <div className="directory-grid">{people.map((person) => {
    const count = grantsFor(person.id).length;
    return <article key={person.id} className="directory-card"><span className="avatar" aria-hidden="true">{initials(person.name)}</span>
      <h3>{person.name}</h3><p>{count ? count + (count === 1 ? " concessão" : " concessões") : "Sem carteira atribuída"}</p>
      <Button variant="secondary" onClick={() => open("person", person.id)}>Ver carteira</Button></article>;
  })}</div>;
}

export function Dashboard({ role, model, visible, open, groupName, grantsFor }) {
  const profile = profiles[role];
  const [destination, label] = profile.action;
  const agenda = <Panel title="Próximos prazos" description="Licitações do cenário de teste" action={<PageLink role={role} to="agenda">Abrir agenda</PageLink>}>
    <Agenda items={visible.opportunities.slice(0, 3)} model={model} open={open} />
  </Panel>;
  let rows, left, note;
  if (role === "admin") {
    const active = model.people.filter((person) => person.active);
    const without = active.filter((person) => person.role === "contador" && !grantsFor(person.id).length).length;
    rows = [["Grupos", model.groups.length, "Equipes cadastradas", "▤"], ["Contas ativas", active.length, "Líderes e contadores", "◎"],
      ["Clientes", model.clients.length, "Municípios e entidades", "◇"], ["Concessões", model.grants.length, "Vínculos registrados", "▦"]];
    left = <>
      <Panel title="Equipes por grupo" description="Pessoas cadastradas em cada grupo" action={<PageLink role={role} to="grupos">Ver grupos</PageLink>}>
        <Distribution rows={model.groups.map((group) => ({ ...group, count: model.people.filter(({ group: id }) => id === group.id).length }))} />
      </Panel>
      <Panel title="Atividade recente" description="Alterações administrativas da demonstração"><ul className="activity">
        {model.activity.slice(0, 4).map((event) => <li key={event.id}><span className="avatar" aria-hidden="true">{initials(event.who)}</span>
          <div><strong>{event.text}</strong><span className="meta">{event.who} · {event.when}</span></div></li>)}
      </ul></Panel>
    </>;
    note = <Panel title="Contadores sem carteira" highlight><p>{without} {without === 1 ? "contador ativo aguarda" : "contadores ativos aguardam"} atribuição.</p>
      <PageLink role={role} to="acessos">Ver pessoas e acessos</PageLink></Panel>;
  } else if (role === "lider") {
    rows = [["Minha equipe", visible.people.length, "Contadores vinculados", "◎"],
      ["Carteiras", visible.people.filter(({ id }) => grantsFor(id).length).length, "Pessoas com concessões", "▤"],
      ["Clientes", visible.clients.length, "Clientes distintos", "◇"], ["Prazos", visible.opportunities.length, "Na agenda da equipe", "◷"]];
    left = <>
      <Panel title="Carteiras por contador" description="Concessões registradas para a equipe" action={<PageLink role={role} to="equipe">Ver equipe</PageLink>}>
        <Distribution rows={visible.people.map((person) => ({ ...person, count: grantsFor(person.id).length }))} />
      </Panel>
      <Panel title="Minha equipe" description="Contadores vinculados neste cenário"><PersonCards people={visible.people} grantsFor={grantsFor} open={open} /></Panel>
    </>;
    note = <Panel title="Clientes em comum" highlight><p>Confira quais municípios e entidades estão atribuídos a mais de uma pessoa da equipe.</p>
      <PageLink role={role} to="carteiras">Ver carteiras da equipe</PageLink></Panel>;
  } else {
    const done = visible.opportunities.filter(({ id }) => model.reviewed.includes(id)).length;
    rows = [["Municípios", visible.clients.filter(({ type }) => type === "Município").length, "Na sua carteira", "▤"],
      ["Entidades", visible.clients.filter(({ type }) => type === "Entidade").length, "Na sua carteira", "◇"],
      ["Oportunidades", visible.opportunities.length, "Na consulta simulada", "≡"], ["Revisados", done, "Neste cenário", "✓"]];
    left = <Panel title="Meus clientes" description="Acessos atribuídos a você" action={<PageLink role={role} to="carteiras">Ver carteira</PageLink>}>
      <ClientCards clients={visible.clients} groupName={groupName} open={open} />
    </Panel>;
    note = <Panel title="Oportunidades a revisar" highlight><p>{visible.opportunities.length - done} registros da sua carteira aguardam revisão na simulação.</p>
      <PageLink role={role} to="licitacoes">Consultar oportunidades</PageLink></Panel>;
  }
  return <div className="dashboard"><section className={"hero " + role}><div className="hero-copy">
    <span className="hero-label">{profile.area}</span><h1>{profile.title}</h1><p>{profile.description}</p>
    <PageLink role={role} to={destination} button>{label}</PageLink></div>
    <div className="hero-art" aria-hidden="true"><i /><i /><i /></div>
  </section><Metrics rows={rows} /><div className="dashboard-columns"><div className="stack">{left}</div><div className="stack">{agenda}{note}</div></div></div>;
}

function SelectFilter({ label, value, setValue, options, empty }) {
  return <label>{label}<select value={value} onChange={(event) => setValue(event.target.value)}>
    <option value="">{empty}</option>{options.map(([key, text]) => <option key={key} value={key}>{text}</option>)}
  </select></label>;
}

function useFilters(initialGroup = "") {
  const [search, setSearch] = useState("");
  const [group, setGroup] = useState(initialGroup);
  const [position, setPosition] = useState("");
  const [status, setStatus] = useState("");
  return { search, setSearch, group, setGroup, position, setPosition, status, setStatus,
    matches(text, id) { return normalize(text).includes(normalize(search.trim())) && (!group || group === id); } };
}

function FilterBar({ filters, groups, people = false, count }) {
  return <><div className="filter-bar">
    <label>Buscar<input type="search" value={filters.search} onChange={(event) => filters.setSearch(event.target.value)}
      placeholder="Digite um nome ou termo" autoComplete="off" /></label>
    {groups && <SelectFilter label="Grupo" value={filters.group} setValue={filters.setGroup} empty="Todos os grupos"
      options={groups.map(({ id, name }) => [id, name])} />}
    {people && <>
      <SelectFilter label="Função" value={filters.position} setValue={filters.setPosition} empty="Todas as funções"
        options={[["lider", "Contador-líder"], ["contador", "Contador"]]} />
      <SelectFilter label="Situação" value={filters.status} setValue={filters.setStatus} empty="Todas as situações"
        options={[["active", "Ativas"], ["inactive", "Desativadas"], ["unassigned", "Sem carteira"]]} />
    </>}
  </div><p className="result-count" role="status">{count} {count === 1 ? "resultado" : "resultados"}</p></>;
}

function EmptyResults() {
  return <p className="empty">Nenhum resultado para os filtros aplicados.</p>;
}

function Table({ label, columns, children }) {
  return <div className="table-region" tabIndex={0} role="region" aria-label={label}>
    <table><thead><tr>{columns.map((heading) => <th key={heading} scope="col">{heading}</th>)}</tr></thead><tbody>{children}</tbody></table>
  </div>;
}

export function PeoplePage({ role, model, visible, groupName, grantsFor, open, initialGroup }) {
  const admin = role === "admin";
  const filters = useFilters(initialGroup);
  const rows = visible.people.filter((person) => {
    const status = filters.status;
    const stateMatch = !status || (status === "active" && person.active) || (status === "inactive" && !person.active)
      || (status === "unassigned" && !grantsFor(person.id).length);
    return filters.matches(person.name, person.group) && (!filters.position || filters.position === person.role) && stateMatch;
  });
  const [title, description] = titles[admin ? "acessos" : "equipe"];
  return <><SectionTitle title={title} description={description} action={admin && <Button onClick={() => open("new-grant")}>Nova concessão</Button>} />
    <section className="panel" aria-label={title}><FilterBar filters={filters} groups={admin ? model.groups : null} people={admin} count={rows.length} />
      <Table label="Tabela de pessoas" columns={["Pessoa", "Grupo", "Função", "Conta", "Carteira"]}>{rows.map((person) => {
        const count = grantsFor(person.id).length;
        return <tr key={person.id}><td><span className="avatar" aria-hidden="true">{initials(person.name)}</span>
          <Button className="list-link" onClick={() => open("person", person.id)}>{person.name}</Button></td>
          <td>{groupName(person.group)}</td><td>{profiles[person.role].role}</td>
          <td><Badge tone={person.active ? "active" : "inactive"}>{person.active ? "Ativa" : "Desativada"}</Badge></td>
          <td>{count ? count + (count === 1 ? " concessão" : " concessões") : <Badge tone="attention">Sem carteira</Badge>}</td></tr>;
      })}</Table>
      {!rows.length && <EmptyResults />}
      {admin && <div className="dialog-body-actions"><Button variant="secondary" onClick={() => open("new-person")}>Cadastrar usuário</Button></div>}
    </section></>;
}

export function GroupsPage({ model, open, selectGroup }) {
  const filters = useFilters();
  const rows = model.groups.filter((group) => filters.matches(group.name));
  return <><SectionTitle title={titles.grupos[0]} description={titles.grupos[1]} action={<Button onClick={() => open("new-group")}>Criar grupo</Button>} />
    <section className="panel" aria-label="Lista de grupos"><FilterBar filters={filters} count={rows.length} />
      <div className="directory-grid">{rows.map((group) => {
        const people = model.people.filter((person) => person.group === group.id);
        const clients = model.clients.filter((client) => client.group === group.id);
        const leaders = people.filter(({ role }) => role === "lider").map(({ name }) => name);
        return <article className="directory-card" key={group.id}><h2>{group.name}</h2>
          <p>{people.length} conta(s) e {clients.length} cliente(s)</p><p>{leaders.join(", ") || "Sem líder cadastrado"}</p>
          <Button variant="secondary" onClick={() => selectGroup(group.id)}>Ver integrantes</Button></article>;
      })}</div>{!rows.length && <EmptyResults />}
    </section></>;
}

export function PortfoliosPage({ role, model, visible, groupName, open }) {
  const filters = useFilters();
  const title = role === "admin" ? titles.clientes[0] : role === "lider" ? titles.carteiras[0] : "Minha carteira";
  const clients = visible.clients.filter((client) => filters.matches(client.name + " " + client.city, client.group));
  function assignmentNames(id) {
    const ids = new Set(visible.grants.filter(({ client }) => client === id).map(({ person }) => person));
    return visible.people.filter((person) => ids.has(person.id)).map(({ name }) => name).join(", ");
  }
  return <><SectionTitle title={title} description="Consulte os clientes disponíveis para este perfil."
    action={role === "admin" && <Button onClick={() => open("new-client")}>Cadastrar cliente</Button>} />
    <section className="panel" aria-label={title}><FilterBar filters={filters} groups={role === "admin" ? model.groups : null} count={clients.length} />
      {clients.length ? <ClientCards clients={clients} groupName={groupName} open={open} assignmentNames={role === "contador" ? undefined : assignmentNames} /> : <EmptyResults />}
    </section></>;
}

export function OpportunitiesPage({ role, model, visible, open }) {
  const filters = useFilters();
  const accountant = role === "contador";
  const rows = visible.opportunities.filter((item) => {
    const client = model.clients.find(({ id }) => item.client === id);
    return filters.matches(item.title + " " + client.name + " " + item.type, client.group);
  });
  return <><SectionTitle title={titles.licitacoes[0]} description={titles.licitacoes[1]} />
    <section className="panel" aria-label="Consulta de licitações"><FilterBar filters={filters} groups={role === "admin" ? model.groups : null} count={rows.length} />
      <Table label="Tabela de licitações" columns={["Objeto", "Modalidade", "Prazo", "Valor estimado", ...(accountant ? ["Revisão"] : [])]}>
        {rows.map((item) => <tr key={item.id}><td><Button className="list-link" onClick={() => open("opportunity", item.id)}>{item.title}</Button>
          <span className="meta">{model.clients.find(({ id }) => item.client === id)?.name}</span></td><td>{item.type}</td>
          <td>{date(item.deadline)}</td><td>{money.format(item.value)}</td>{accountant && <td>
            {model.reviewed.includes(item.id) ? <Badge tone="active">Revisado</Badge> : <Badge tone="attention">A revisar</Badge>}</td>}</tr>)}
      </Table>{!rows.length && <EmptyResults />}
    </section></>;
}

export function CalendarPage({ role, model, visible, open }) {
  const label = menuItems(role).find(([id]) => id === "agenda")[1];
  return <><SectionTitle title={label} description={titles.agenda[1]} />
    <section className="panel" aria-label="Prazos simulados"><Agenda items={visible.opportunities} model={model} open={open} showStatus={role === "contador"} /></section></>;
}
