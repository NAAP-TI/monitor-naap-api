import React, { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { activity, clients, grants, groups, people, profiles } from "./fixtures.js";
import { Button, CalendarPage, Dashboard, GroupsPage, Icon, OpportunitiesPage, PeoplePage, PortfoliosPage,
  date, grantCovers, initials, menuItems, money, normalize, scope } from "./views.jsx";
import "./design.css";

const pages = { inicio: Dashboard, acessos: PeoplePage, equipe: PeoplePage, grupos: GroupsPage,
  clientes: PortfoliosPage, carteiras: PortfoliosPage, licitacoes: OpportunitiesPage, agenda: CalendarPage };

function route() {
  const [name, path] = location.hash.slice(1).split("/");
  const role = Object.hasOwn(profiles, name) ? name : "admin";
  const page = menuItems(role).some(([id]) => id === path) ? path : "inicio";
  return { role, page };
}

function Sidebar({ role, page, profile, expanded, close, toggleRef }) {
  const sidebarRef = useRef(null);
  useEffect(() => {
    if (expanded) sidebarRef.current?.querySelector('a[aria-current="page"]')?.focus();
  }, [expanded]);
  return <aside ref={sidebarRef} className={expanded ? "sidebar open" : "sidebar"} id="sidebar" aria-label="Menu principal"
    onKeyDown={(event) => {
      if (event.key === "Escape" && expanded) {
        close();
        toggleRef.current?.focus();
      }
    }}>
    <a className="brand" href={"#" + role + "/inicio"} onClick={close}>
      <span className="brand-mark" aria-hidden="true"><i /><i /><i /></span><span>NAAP <strong>Monitor</strong></span>
    </a>
    <nav aria-label="Navegação por perfil">{profile.menu.map(([heading, links]) =>
      <div key={heading} className="nav-group"><span>{heading}</span>
        {links.map(([id, name, symbol]) => <a key={id} className="nav-link" href={"#" + role + "/" + id}
          aria-current={id === page ? "page" : undefined} onClick={close}><Icon>{symbol}</Icon>{name}</a>)}
      </div>)}</nav>
    <div className="sidebar-account"><span className="avatar" aria-hidden="true">{initials(profile.name)}</span>
      <div><strong>{profile.name}</strong><span>{profile.role}</span></div></div>
  </aside>;
}

function Topbar({ role, page, profile, expanded, toggle, toggleRef }) {
  return <header className="topbar"><div className="topbar-location">
    <Button className="icon-button menu-toggle" ref={toggleRef} onClick={toggle} aria-controls="sidebar"
      aria-expanded={expanded} aria-label={expanded ? "Fechar menu" : "Abrir menu"}>☰</Button>
    <span>{profile.area}</span><span className="topbar-divider" aria-hidden="true" />
    <strong>{menuItems(role).find(([id]) => id === page)[1]}</strong>
  </div><div className="preview-controls">
    <span className="demo-label">Dados simulados</span>
    <label className="role-control"><span>Visualizar como</span><select value={role} onChange={(event) => {
      location.hash = "#" + event.target.value + "/inicio";
    }}>
      {Object.entries(profiles).map(([key, value]) => <option key={key} value={key}>{value.role}</option>)}
    </select></label>
  </div></header>;
}

function Details({ rows }) {
  return <dl>{rows.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>;
}

function MockForm({ children, onSubmit, error, submit, disabled }) {
  return <form className="dialog-form" onSubmit={(event) => {
    event.preventDefault();
    onSubmit(Object.fromEntries([...new FormData(event.currentTarget)].map(([key, value]) => [key, value.trim()])));
  }}>
    {children}<p className="form-error" role="alert">{error}</p>
    <button className="button" type="submit" disabled={disabled}>{submit}</button>
  </form>;
}

function GroupField({ groups }) {
  return <label>Grupo<select name="group" required>
    {groups.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
  </select></label>;
}

function GrantForm({ personId, model, groupName, grantsFor, onSubmit, error }) {
  const candidates = model.people.filter(({ active }) => active);
  const [person, setPerson] = useState(candidates.some(({ id }) => id === personId) ? personId : candidates[0]?.id || "");
  const group = candidates.find(({ id }) => id === person)?.group;
  const assigned = new Set(grantsFor(person).map(({ client }) => client));
  const eligible = model.clients.filter(({ id, group: groupId }) => groupId === group && !assigned.has(id));
  return <MockForm submit="Conceder acesso" disabled={!eligible.length} onSubmit={onSubmit} error={error}>
    <label>Pessoa<select name="person" value={person} required onChange={(event) => setPerson(event.target.value)}>
      {candidates.map(({ id, name, group: groupId }) => <option key={id} value={id}>{name} · {groupName(groupId)}</option>)}
    </select></label>
    <label>Cliente<select key={person} name="client" required>{eligible.length
      ? eligible.map(({ id, name }) => <option key={id} value={id}>{name}</option>)
      : <option value="">Nenhum cliente disponível</option>}
    </select></label>
  </MockForm>;
}

function dialogContent(context, modal, actions) {
  const { role, model, visible, groupName, grantsFor } = context;
  const { id, type } = modal;
  const { open, save, error, revoke, review } = actions;

  if (type === "person") {
    const person = visible.people.find((candidate) => candidate.id === id);
    if (!person) return null;
    const assignments = grantsFor(id);
    return [person.name, <>
      <Details rows={[["Função", profiles[person.role].role], ["Grupo", groupName(person.group)],
        ["Conta", person.active ? "Ativa" : "Desativada"]]} />
      <h3>Concessões registradas</h3>
      {assignments.length ? <ul className="activity">{assignments.map((grant) => {
        const client = model.clients.find(({ id }) => id === grant.client);
        return <li key={grant.id}><div><strong>{client.name}</strong>
          <span className="meta">{client.type === "Município" ? "Todo o município" : "Somente a entidade"}</span></div>
          {role === "admin" && <Button variant="secondary" onClick={() => open("confirm-revoke", grant.id)}>Revogar</Button>}</li>;
      })}</ul> : <p>Sem carteira atribuída.</p>}
      {role === "admin" && person.active && <div className="dialog-body-actions">
        <Button onClick={() => open("new-grant", id)}>Conceder acesso</Button></div>}
    </>];
  }
  if (type === "client") {
    const client = visible.clients.find((candidate) => candidate.id === id);
    if (!client) return null;
    const personIds = new Set(model.grants.filter((grant) => {
      const registered = model.clients.find(({ id }) => id === grant.client);
      return registered && grantCovers(registered, client);
    }).map(({ person }) => person));
    const people = visible.people.filter((person) => personIds.has(person.id));
    return [client.name, <>
      <Details rows={[["Grupo", groupName(client.group)], ["Município", client.city],
        ["Tipo de acesso", client.type === "Município" ? "Todo o município" : "Somente a entidade"]]} />
      {role !== "contador" && <><h3>Pessoas com concessão registrada</h3>
        {people.length ? <ul className="activity">{people.map((person) => <li key={person.id}><div><strong>{person.name}</strong>
          <span className="meta">{person.active ? "Conta ativa" : "Conta desativada"}</span></div></li>)}</ul>
          : <p>Nenhuma concessão registrada.</p>}</>}
    </>];
  }
  if (type === "opportunity") {
    const item = visible.opportunities.find((candidate) => candidate.id === id);
    if (!item) return null;
    const name = model.clients.find(({ id }) => id === item.client)?.name;
    return [item.title, <>
      <Details rows={[["Cliente", name], ["Modalidade", item.type], ["Prazo", date(item.deadline)], ["Valor estimado", money.format(item.value)]]} />
      <p>Publicação fictícia usada para revisar o fluxo da interface.</p>
      {role === "contador" && <div className="dialog-body-actions"><Button onClick={() => review(id)}>
        {model.reviewed.includes(id) ? "Voltar para a revisar" : "Marcar como revisado"}</Button></div>}
    </>];
  }
  if (role !== "admin") return null;
  if (type === "new-group") return ["Criar grupo", <MockForm submit="Criar grupo" error={error} onSubmit={(data) => save("group", data)}>
    <label>Nome do grupo<input required name="name" maxLength={55} autoComplete="off" /></label></MockForm>];
  if (type === "new-person") return ["Cadastrar usuário", <MockForm submit="Cadastrar usuário" error={error} onSubmit={(data) => save("person", data)}>
    <label>Nome completo<input required name="name" maxLength={70} autoComplete="off" /></label>
    <GroupField groups={model.groups} />
    <label>Função<select name="role" required><option value="contador">Contador</option><option value="lider">Contador-líder</option></select></label>
  </MockForm>];
  if (type === "new-client") return ["Cadastrar cliente", <MockForm submit="Cadastrar cliente" error={error} onSubmit={(data) => save("client", data)}>
    <label>Nome do cliente<input required name="name" maxLength={80} autoComplete="off" /></label>
    <label>Município<input required name="city" maxLength={65} autoComplete="off" /></label>
    <GroupField groups={model.groups} />
    <label>Tipo<select name="type" required><option>Município</option><option>Entidade</option></select></label></MockForm>];
  if (type === "new-grant") return ["Nova concessão", <GrantForm key={id} personId={id} model={model} groupName={groupName} grantsFor={grantsFor}
    onSubmit={(data) => save("grant", data)} error={error} />];
  const grant = model.grants.find((candidate) => candidate.id === id);
  if (!grant) return null;
  const person = model.people.find(({ id }) => id === grant.person);
  const client = model.clients.find(({ id }) => id === grant.client);
  return ["Revogar concessão", <>
    <Details rows={[["Pessoa", person.name], ["Cliente", client.name], ["Abrangência", client.type === "Município" ? "Todo o município" : "Somente a entidade"]]} />
    <div className="dialog-body-actions"><Button variant="secondary" onClick={() => open("person", person.id)}>Voltar</Button>
      <Button variant="danger" onClick={() => revoke(id)}>Confirmar revogação</Button></div>
  </>];
}

function App() {
  const [active, setActive] = useState(route);
  const [model, setModel] = useState(() => ({
    groups, clients, grants, people, reviewed: [], activity: activity.map((event, index) => ({ ...event, id: "seed-" + index })),
  }));
  const [expanded, setExpanded] = useState(false);
  const [initialGroup, setInitialGroup] = useState("");
  const [modal, setModal] = useState(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const sequence = useRef(0);
  const noticeTimeout = useRef();
  const pageRef = useRef();
  const toggleRef = useRef();
  const dialogRef = useRef();
  const closeRef = useRef();
  const { role, page } = active;
  const profile = profiles[role];
  const visible = scope(role, model);
  const groupName = (id) => model.groups.find((group) => id === group.id)?.name;
  const grantsFor = (id) => model.grants.filter(({ person }) => person === id);
  const context = { role, model, visible, groupName, grantsFor, open, initialGroup, selectGroup };
  const Component = pages[page];
  const details = modal && dialogContent(context, modal, { open, save, revoke, review, error });

  useEffect(() => {
    function syncRoute() {
      const next = route();
      if (next.page !== "acessos") setInitialGroup("");
      setActive(next);
      setModal(null);
      setExpanded(false);
      pageRef.current?.focus({ preventScroll: true });
      window.scrollTo(0, 0);
    }
    window.addEventListener("hashchange", syncRoute);
    return () => {
      window.removeEventListener("hashchange", syncRoute);
      clearTimeout(noticeTimeout.current);
    };
  }, []);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (modal && !dialog.open) dialog.showModal();
    else if (modal) closeRef.current?.focus();
    else if (dialog.open) dialog.close();
  }, [modal]);

  function open(type, id = "") {
    setModal({ type, id });
    setError("");
  }

  function selectGroup(id) {
    setInitialGroup(id);
    location.hash = "#admin/acessos";
  }

  function notify(message) {
    setNotice(message);
    clearTimeout(noticeTimeout.current);
    noticeTimeout.current = setTimeout(() => setNotice(""), 4200);
  }

  function record(next, text, id) {
    return { ...next, activity: [{ id, who: profiles.admin.name, text, when: "Agora" }, ...next.activity] };
  }

  function save(kind, data) {
    if (role !== "admin") return;
    const id = "new-" + ++sequence.current;
    let next, message;
    if (kind === "group" && data.name && !model.groups.some(({ name }) => normalize(name) === normalize(data.name))) {
      next = { ...model, groups: [...model.groups, { id, name: data.name }] };
      message = "Grupo criado: " + data.name;
    } else if (kind === "person" && data.name && groupName(data.group) && ["lider", "contador"].includes(data.role)) {
      next = { ...model, people: [...model.people, { id, ...data, active: true }] };
      message = "Usuário cadastrado: " + data.name;
    } else if (kind === "client" && data.name && data.city && groupName(data.group) && ["Município", "Entidade"].includes(data.type)) {
      next = { ...model, clients: [...model.clients, { id, ...data }] };
      message = "Cliente cadastrado: " + data.name;
    } else if (kind === "grant") {
      const person = model.people.find(({ id }) => id === data.person);
      const client = model.clients.find(({ id }) => id === data.client);
      if (person?.active && client?.group === person.group && !grantsFor(person.id).some((grant) => grant.client === client.id)) {
        next = { ...model, grants: [...model.grants, { id, person: person.id, client: client.id }] };
        message = "Concessão registrada para " + person.name;
      }
    }
    if (!next) {
      setError("Confira os dados. O registro está incompleto, duplicado ou fora do grupo.");
      return;
    }
    setModel(record(next, message, id));
    setModal(null);
    notify(message + " na prévia.");
  }

  function revoke(id) {
    if (role !== "admin") return;
    const grant = model.grants.find((candidate) => candidate.id === id);
    if (!grant) return;
    const person = model.people.find(({ id }) => id === grant.person);
    setModel(record({ ...model, grants: model.grants.filter((candidate) => candidate.id !== id) },
      "Revogou uma concessão de " + person.name, "event-" + ++sequence.current));
    open("person", person.id);
    notify("Concessão revogada na prévia.");
  }

  function review(id) {
    if (role !== "contador" || !visible.opportunities.some((item) => item.id === id)) return;
    const marked = model.reviewed.includes(id);
    setModel({ ...model, reviewed: marked ? model.reviewed.filter((value) => value !== id) : [...model.reviewed, id] });
    setModal(null);
    notify(marked ? "Prazo voltou para revisão." : "Marcado como revisado na prévia.");
  }

  return <>
    <a className="skip" href="#content" onClick={(event) => { event.preventDefault(); pageRef.current?.focus(); }}>Ir para o conteúdo</a>
    <Sidebar role={role} page={page} profile={profile} expanded={expanded} close={() => setExpanded(false)} toggleRef={toggleRef} />
    <div className="workspace"><Topbar role={role} page={page} profile={profile} expanded={expanded}
      toggle={() => setExpanded(!expanded)} toggleRef={toggleRef} />
      <main id="content" ref={pageRef} tabIndex={-1}><Component key={role + "/" + page} {...context} /></main></div>
    <dialog ref={dialogRef} aria-labelledby="dialog-title" onClose={() => setModal(null)}>
      <div className="dialog-header"><h2 id="dialog-title">{details?.[0]}</h2><form method="dialog">
        <button type="submit" className="icon-button" ref={closeRef} aria-label="Fechar detalhes" autoFocus>×</button>
      </form></div><div id="dialog-body">{details?.[1]}</div>
    </dialog>
    <div className="toast" role="status" aria-live="polite">{notice}</div>
  </>;
}

createRoot(document.getElementById("root")).render(<App />);
