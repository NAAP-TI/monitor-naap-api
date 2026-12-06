import React, { useLayoutEffect, useState } from "react";
import { createRoot } from "react-dom/client";

const roots = new WeakMap();

function render(target, panel) {
  if (!roots.has(target)) roots.set(target, createRoot(target));
  roots.get(target).render(panel);
}

function Hero({ area, title, children, href, action }) {
  return <div className="management-hero">
    <div className="management-hero-copy">
      <span className="management-hero-label">{area}</span>
      <h1>{title}</h1>
      <p>{children}</p>
      <a className="management-cta" href={href}>{action}</a>
    </div>
    <div className="management-hero-art" aria-hidden="true"><i /><i /><i /></div>
  </div>;
}

function Metrics({ items, label }) {
  return <div className="metrics management-metrics" aria-label={label}>
    {items.map(([title, value, description]) => <div className="panel metric" key={title}>
      <span>{title}</span><strong>{value}</strong><p>{description}</p>
    </div>)}
  </div>;
}

function ManagementDashboard({ groups }) {
  let activeAccounts = 0;
  let clients = 0;
  let grants = 0;
  let unassigned = 0;
  let largestGroup = 1;
  for (const group of groups) {
    const membersWithAccess = new Set(group.assignments.map(({ username }) => username));
    for (const person of group.users) {
      if (!person.enabled) continue;
      activeAccounts++;
      if (!membersWithAccess.has(person.username)) unassigned++;
    }
    clients += group.municipalities.length + group.entities.length;
    grants += group.assignments.length;
    largestGroup = Math.max(largestGroup, group.users.length);
  }
  const items = [
    ["Grupos", groups.length, "Equipes cadastradas"],
    ["Contas ativas", activeAccounts, "Contadores com conta ativa"],
    ["Clientes", clients, "Cadastros de municípios e entidades"],
    ["Concessões", grants, "Vínculos sem revogação"],
  ];
  let assignmentStatus = "Nenhum contador ativo cadastrado.";
  if (unassigned === 1) assignmentStatus = "1 contador ativo aguarda atribuição.";
  else if (unassigned > 1) assignmentStatus = `${unassigned} contadores ativos aguardam atribuição.`;
  else if (activeAccounts) assignmentStatus = "Todos os contadores ativos têm carteira.";

  return <>
    <Hero area="Gestão do escritório" title="Painel administrativo" href="#acessos" action="Gerenciar acessos">
      Acompanhe equipes, carteiras e concessões de acesso em uma só visão.
    </Hero>
    <Metrics items={items} label="Indicadores de Gestão" />
    <div className="overview-grid management-summary">
      <section className="panel admin-panel" aria-labelledby="management-teams-title">
        <div className="management-summary-heading">
          <div><h2 id="management-teams-title">Equipes por grupo</h2><p>Pessoas cadastradas em cada grupo</p></div>
          <a href="#grupos">Ver grupos</a>
        </div>
        {groups.length ? <ul className="management-teams">
          {groups.map(({ id, name, users }) => <li key={id}>
            <span>{name}</span><meter max={largestGroup} value={users.length} aria-label={`Contas cadastradas em ${name}`} />
            <strong>{users.length}</strong>
          </li>)}
        </ul> : <p className="city-code">Nenhum grupo cadastrado.</p>}
      </section>
      <section className="panel admin-panel" aria-labelledby="management-unassigned-title">
        <div className="management-summary-heading"><div>
          <h2 id="management-unassigned-title">Contadores sem carteira</h2><p>{assignmentStatus}</p>
        </div><a href="#acessos">Ver acessos</a></div>
        <a className="management-operation-link" href="/perfil/licitacoes">Consultar licitações no PNCP</a>
      </section>
    </div>
  </>;
}

function PrivateNote({ municipality, cnpj, label }) {
  const [draft, setDraft] = useState(null);
  const [saved, setSaved] = useState(null);
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [feedback, setFeedback] = useState({ text: "", error: false });
  const endpoint = `/api/perfil/carteiras/${municipality}/anotacao${cnpj ? `?${new URLSearchParams({ cnpj })}` : ""}`;

  async function load(replaceDraft = false) {
    if (busy) return;
    setBusy(true);
    setReady(false);
    setFeedback({ text: "Carregando anotação…", error: false });
    try {
      const data = await window.naapRequest(endpoint);
      const dirty = saved && draft.trim() !== saved.content;
      const newer = !replaceDraft && dirty && saved.revision !== data.revision;
      if (replaceDraft || !dirty) { setDraft(data.content); setSaved(data); }
      setConflict(Boolean(newer));
      setFeedback({ text: newer ? "A versão salva mudou. Copie seu rascunho se precisar preservá-lo." : "", error: Boolean(newer) });
      setReady(true);
    } catch (error) {
      if (error.status === 404) { setDraft(null); setSaved(null); setConflict(false); }
      setFeedback({ text: error.message, error: true });
    } finally {
      setBusy(false);
    }
  }

  async function save(event) {
    event.preventDefault();
    if (!ready || busy || conflict || draft.trim() === saved.content) return;
    setBusy(true);
    setFeedback({ text: "Salvando…", error: false });
    try {
      const data = await window.naapRequest(endpoint, { method: "PUT", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content: draft, revision: saved.revision }) });
      setDraft(data.content);
      setSaved(data);
      setFeedback({ text: "Anotação salva.", error: false });
    } catch (error) {
      if (error.status === 404) { setDraft(null); setSaved(null); setReady(false); }
      if (error.status === 409) {
        setConflict(true);
        setFeedback({ text: `${error.message} Copie seu rascunho se precisar preservá-lo.`, error: true });
        return;
      }
      setFeedback({ text: error.message, error: true });
    } finally {
      setBusy(false);
    }
  }

  return <details className="private-note" onToggle={(event) => {
    if (event.currentTarget.open) load();
  }}>
    <summary>Anotação particular<span className="sr-only"> para {label}</span></summary>
    {!ready ? (feedback.error && <button type="button" onClick={() => load()} disabled={busy}>Tentar novamente</button>)
      : <form onSubmit={save}>
          <label>Anotação para {label}<textarea rows={4} maxLength={2000} value={draft} readOnly={busy}
            onChange={(event) => setDraft(event.target.value)} /></label>
          {conflict ? <button type="button" onClick={() => load(true)}>Carregar versão salva</button>
            : <button type="submit" className="primary" disabled={busy || draft.trim() === saved.content}>Salvar anotação</button>}
        </form>}
    <p role="status" className={feedback.error ? "feedback error" : "feedback"}>{feedback.text}</p>
  </details>;
}

function Portfolio({ profile }) {
  const { account, group, municipalities } = profile;
  const entities = municipalities.reduce((total, city) => total + city.entities.length, 0);
  const items = [
    ["Prefeituras", municipalities.length, "Municípios atribuídos"],
    ["Entidades", entities, "Órgãos na sua carteira"],
  ];

  useLayoutEffect(() => {
    if (location.hash === "#carteiras" || location.hash === "#notificacoes") {
      document.getElementById(location.hash.slice(1))?.scrollIntoView();
    }
  }, []);

  return <>
    <Hero area={group} title="Painel do contador" href="/perfil/licitacoes" action="Consultar licitações">
      Acompanhe as prefeituras e entidades atribuídas à sua conta.
    </Hero>
    <Metrics items={items} label="Indicadores da carteira" />
    <section aria-labelledby="carteiras-title" id="carteiras">
      <div className="heading"><h2 id="carteiras-title">Minhas Carteiras</h2><p>{account} · {group}</p></div>
      {municipalities.length ? <div className="portfolio-grid">
        {municipalities.map(({ code, name, municipal_scope: municipalScope, entities: cityEntities }) => <article className="panel municipality-card" key={code}>
          <h3>{name}</h3><p className="city-code">IBGE {code}</p>
          {municipalScope && <PrivateNote municipality={code} label={name} />}
          {cityEntities.length ? <ul className="entity-list">
            {cityEntities.map((entity) => <li key={entity.cnpj}>
              <div><strong>{entity.name}</strong><span>CNPJ {entity.cnpj}</span></div>
              <PrivateNote municipality={code} cnpj={entity.cnpj} label={entity.name} />
            </li>)}
          </ul> : <p className="city-code">Nenhuma entidade disponível nesta atribuição.</p>}
        </article>)}
      </div> : <div className="panel empty"><strong>Nenhuma carteira atribuída</strong>
        <p>As prefeituras aparecem aqui quando o administrador faz a atribuição.</p>
      </div>}
    </section>
  </>;
}

export function renderManagementDashboard(target, groups) {
  render(target, <ManagementDashboard groups={groups} />);
}

export function renderPortfolio(target, profile) {
  render(target, <Portfolio profile={profile} />);
}
