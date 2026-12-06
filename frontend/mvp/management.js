"use strict";

const find = (id) => document.getElementById(id);
const content = find("management-content");
const groupFilter = find("management-group");
const search = find("management-search");
const stateFilter = find("management-state");
const assignment = find("assign-form");
const clientDialog = find("access-client");
const forms = [...content.querySelectorAll("form[data-operation]")];
const sections = {
  inicio: { id: "management-home", title: "Painel administrativo", location: "Visão geral" },
  acessos: { id: "access-overview", title: "Pessoas e acessos", description: "Consulte pessoas e concessões por grupo." },
  grupos: { id: "access-registration", title: "Grupos e usuários", description: "Cadastre grupos e gerencie as contas de cada equipe." },
  administradores: { id: "access-administrators", title: "Administradores", description: "Gerencie as contas com acesso à Gestão do escritório." },
  cadastros: { id: "access-registry", title: "Municípios e entidades", description: "Cadastre os clientes disponíveis para atribuição em cada grupo." },
};
const managementPath = "/api/gestao";
const administratorsPath = managementPath + "/administradores";
let groups = [];
let administrators = [];
let selectedPerson = null;
let selectedClient = null;
let busy = false;
let sectionFocusPending = false;
let renderManagementDashboard;
const panelModule = import("/static/panels.js").catch(() => null);

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function action(text, onClick, className) {
  const button = element("button", text, className);
  button.type = "button";
  button.addEventListener("click", onClick);
  return button;
}

function options(select, placeholder, values) {
  const previous = select.value;
  select.replaceChildren(new Option(placeholder, ""));
  for (const [id, label] of values) select.add(new Option(label, id));
  if (values.some(([id]) => id === previous)) select.value = previous;
}

function message(value, error = false) {
  const status = find("management-status");
  status.textContent = value;
  status.classList.toggle("error", error);
}

function normalize(value) {
  return value.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase("pt-BR");
}

const roleLabel = (person) => person.role === "team-lead" ? "Contador-líder" : "Contador";

function currentSection() {
  const hash = location.hash.slice(1);
  return Object.hasOwn(sections, hash) ? hash : "inicio";
}

function focusSection() {
  if (busy) {
    sectionFocusPending = true;
    return;
  }
  const title = currentSection() === "inicio" ? "management-home" : "management-title";
  find(content.hidden ? "management-status" : title).focus();
}

function directory(groupId) {
  return window.naapRequest(managementPath + "?" + new URLSearchParams({ group_id: groupId }));
}

async function loadGroups() {
  const list = await window.naapRequest(managementPath);
  const loaded = [];
  // The existing API scopes each read to one group. Bound simultaneous requests.
  for (let offset = 0; offset < list.length; offset += 4) {
    const batch = await Promise.all(list.slice(offset, offset + 4).map(async (group) =>
      ({ ...group, ...await directory(group.id) })));
    loaded.push(...batch);
  }
  groups = loaded;
  options(groupFilter, "Todos os grupos", groups.map(({ id, name }) => [id, name]));
  render();
  content.hidden = false;
}

function grantLabel(group, grant) {
  const city = group.municipalities.find(({ ibge }) => ibge === grant.ibge)?.name || grant.ibge;
  const entity = group.entities.find(({ ibge, cnpj }) => ibge === grant.ibge && cnpj === grant.cnpj)?.name;
  return { city, name: grant.cnpj ? entity || grant.cnpj : city, scope: grant.cnpj ? "Entidade específica" : "Todo o município" };
}

function card(title, detail, badge, metadata, onClick) {
  const button = action("", onClick, "access-card");
  button.append(element("span", badge, "access-badge"), element("strong", title), element("span", detail));
  if (metadata) button.append(element("span", metadata, "access-card-meta"));
  return button;
}

function renderOverview() {
  const query = normalize(search.value.trim());
  const groupList = groups.filter(({ id }) => !groupFilter.value || id === groupFilter.value);
  const allGroups = find("access-groups");
  allGroups.replaceChildren();
  let total = 0;
  for (const group of groupList) {
    const people = group.users.filter((person) =>
      (!stateFilter.value || (stateFilter.value === "active") === person.enabled) &&
      normalize(person.name + " " + person.username).includes(query));
    total += people.length;
    const grants = new Map();
    for (const { username } of group.assignments) grants.set(username, (grants.get(username) || 0) + 1);

    const section = element("section", "", "panel admin-panel access-group");
    const heading = element("div", "", "access-group-heading");
    heading.append(element("h2", group.name), element("span", String(people.length), "access-badge"));
    section.append(heading);
    if (people.length) {
      const grid = element("div", "", "access-card-grid");
      for (const person of people) {
        const count = grants.get(person.username) || 0;
        const clientCount = count ? (count === 1 ? "1 concessão" : count + " concessões") : "Sem carteira atribuída";
        const personCard = card(person.name, "@" + person.username + " · " + roleLabel(person), person.enabled ? "Ativa" : "Desativada", clientCount, () => {
          selectedPerson = { groupId: group.id, username: person.username };
          assignment.reset();
          render();
          find("access-person-title").focus();
        });
        personCard.dataset.group = group.id;
        personCard.dataset.user = person.username;
        grid.append(personCard);
      }
      section.append(element("h3", "Contadores"), grid);
    } else {
      section.append(element("p", query || stateFilter.value ? "Nenhuma pessoa corresponde aos filtros." : "Nenhuma conta cadastrada.", "city-code"));
    }
    allGroups.append(section);
  }
  find("access-summary").textContent = groupList.length
    ? total + (total === 1 ? " pessoa encontrada" : " pessoas encontradas")
    : "Nenhum grupo cadastrado. Use Grupos e usuários para criar o primeiro.";
}

function selection() {
  const group = groups.find(({ id }) => id === selectedPerson?.groupId);
  const person = group?.users.find(({ username }) => username === selectedPerson.username);
  return person ? { group, person } : null;
}

function updateScopes() {
  const selected = selection();
  const ibge = assignment.elements.ibge.value;
  const available = selected?.group.entities.filter((entity) => entity.ibge === ibge) || [];
  const scopes = available.map(({ cnpj, name }) => [cnpj, name + " (" + cnpj + ")"]);
  if (ibge) scopes.unshift(["municipality", "Todo o município, incluindo entidades futuras"]);
  options(assignment.elements.cnpj, "Selecione o escopo", scopes);
}

function renderPerson({ group, person }) {
  find("access-person-title").textContent = person.name;
  find("access-person-meta").textContent = [group.name, roleLabel(person), "@" + person.username,
    person.enabled ? "Conta ativa" : "Conta desativada"].join(" · ");
  const grants = group.assignments.filter(({ username }) => username === person.username);
  find("access-portfolio-note").textContent = !person.enabled
    ? "Conta desativada. As concessões registradas abaixo não dão acesso enquanto a conta estiver desativada."
    : grants.length ? "" : "Nenhuma carteira atribuída.";
  const cards = grants.map((grant) => {
    const scope = grantLabel(group, grant);
    const detail = grant.cnpj ? scope.city + " · CNPJ " + grant.cnpj : "IBGE " + grant.ibge;
    return card(scope.name, detail, scope.scope, "", () => openClient(group, person, grant));
  });
  find("access-clients").replaceChildren(...cards);
  find("access-grant").hidden = !person.enabled;
  options(assignment.elements.ibge, "Selecione o município", group.municipalities.map(({ ibge, name }) => [ibge, name]));
  updateScopes();
}

function row(text, button) {
  const item = element("li");
  item.append(element("span", text));
  if (button) item.append(button);
  return item;
}

function renderRegistry(group) {
  for (const field of content.querySelectorAll("[data-requires-group]")) field.disabled = !group;
  for (const hint of content.querySelectorAll("[data-select-group]")) hint.hidden = Boolean(group);
  options(find("access-registry").querySelector("[data-municipality]"), "Selecione o município",
    (group?.municipalities || []).map(({ ibge, name }) => [ibge, name]));
  find("management-users").replaceChildren(...(group?.users || []).map((person) => {
    const label = `${person.name} (@${person.username}) · ${roleLabel(person)}`;
    if (!person.enabled) return row(label + " · desativada");
    const buttons = element("div", "", "access-actions");
    const isLead = person.role === "team-lead";
    buttons.append(action(isLead ? "Remover liderança" : "Tornar líder", () => {
      const operation = isLead ? "Remover a liderança de " : "Conceder liderança do grupo a ";
      if (confirm(operation + person.name + "?")) {
        update({ operation: "set-role", username: person.username, role: isLead ? "accountant" : "team-lead" }, group.id);
      }
    }), action("Desativar", () => {
        if (confirm("Desativar a conta de " + person.name + " e encerrar suas sessões?")) {
          update({ operation: "disable-account", username: person.username }, group.id);
        }
    }));
    return row(label, buttons);
  }));
  find("management-municipalities").replaceChildren(...(group?.municipalities || []).map(({ name, ibge }) => row(name + " · IBGE " + ibge)));
  find("management-entities").replaceChildren(...(group?.entities || []).map(({ name, cnpj }) => row(name + " · CNPJ " + cnpj)));
}

function renderAdministrators() {
  find("management-administrators").replaceChildren(...administrators.map((person) => {
    const status = person.current ? "Sua conta" : person.enabled ? "Ativa" : "Revogada";
    const label = `${person.name} (@${person.username}) · ${status}`;
    return row(label, person.enabled && !person.current ? action("Revogar acesso", () => {
      if (confirm("Revogar o acesso administrativo de " + person.name + " e encerrar suas sessões?")) {
        update({ operation: "revoke-administrator", username: person.username });
      }
    }) : null);
  }));
}

function render() {
  const page = currentSection();
  const section = sections[page];
  const home = page === "inicio";
  const selected = page === "acessos" ? selection() : null;
  find("management-heading").hidden = home;
  find("management-title").textContent = section.title;
  find("management-description").textContent = section.description || "";
  find("management-location").textContent = section.location || section.title;
  document.title = "NAAP Monitor — " + section.title;
  find("management-toolbar").hidden = home || page === "administradores";
  find("management-filters").hidden = page !== "acessos";
  for (const [key, section] of Object.entries(sections)) find(section.id).hidden = key !== page;
  find("access-overview").hidden = page !== "acessos" || Boolean(selected);
  find("access-person").hidden = !selected;
  if (home) renderManagementDashboard?.(find("management-panel"), groups);
  else if (selected) renderPerson(selected);
  else if (page === "acessos") renderOverview();
  else if (page === "administradores") renderAdministrators();
  else renderRegistry(groups.find(({ id }) => id === groupFilter.value));
}

function showRevokeConfirmation(confirming) {
  find("access-revoke-start").hidden = confirming;
  find("access-revoke-confirmation").hidden = !confirming;
  find("access-client-status").textContent = "";
  find(confirming ? "access-revoke-cancel" : "access-revoke-start").focus();
}

function openClient(group, person, grant) {
  const scope = grantLabel(group, grant);
  selectedClient = { groupId: group.id, grantId: grant.id };
  find("access-client-title").textContent = scope.name;
  const details = element("dl");
  const entries = [["Pessoa", person.name + " (@" + person.username + ")"], ["Grupo", group.name],
    ["Município", scope.city + " · IBGE " + grant.ibge], ["Abrangência", scope.scope]];
  if (grant.cnpj) entries.push(["CNPJ", grant.cnpj]);
  for (const [label, value] of entries) {
    const item = element("div");
    item.append(element("dt", label), element("dd", value));
    details.append(item);
  }
  const entities = group.entities.filter(({ ibge, cnpj }) => ibge === grant.ibge && (!grant.cnpj || grant.cnpj === cnpj));
  const description = find("access-client-description");
  description.replaceChildren(details);
  if (!grant.cnpj) {
    description.append(element("p", "A concessão inclui todas as entidades do município, inclusive futuros cadastros."));
    if (entities.length) {
      const list = element("ul", "", "entity-list");
      for (const { name, cnpj } of entities) list.append(row(name + " · CNPJ " + cnpj));
      description.append(list);
    }
  }
  find("access-revoke-scope").textContent = person.name + " · " + scope.name + " · " + scope.scope;
  showRevokeConfirmation(false);
  clientDialog.showModal();
}

async function run(work) {
  if (busy) return;
  busy = true;
  content.inert = true;
  clientDialog.inert = true;
  find("sign-out").disabled = true;
  find("management-retry").hidden = true;
  message("Carregando…");
  try {
    await work();
  } finally {
    content.inert = false;
    clientDialog.inert = false;
    find("sign-out").disabled = false;
    busy = false;
    if (sectionFocusPending) {
      sectionFocusPending = false;
      focusSection();
    }
  }
}

function recover(error, saved = false) {
  const denied = error.status === 401 || error.status === 403;
  content.hidden = true;
  groups = [];
  administrators = [];
  if (clientDialog.open) clientDialog.close();
  find("management-login").hidden = !denied;
  find("management-retry").hidden = denied;
  message((saved ? "Alteração salva. Atualize o painel para conferir o resultado. " : "") + error.message, true);
}

async function reload() {
  await run(async () => {
    try {
      const account = find("management-account");
      if (account.hidden) {
        const profile = await window.naapRequest("/api/minhas-carteiras");
        find("management-account-name").textContent = profile.account;
        find("management-initials").textContent = profile.account.trim().split(/\s+/u).slice(0, 2)
          .map((word) => Array.from(word)[0] || "").join("").toLocaleUpperCase("pt-BR");
        account.hidden = false;
        window.naapNavigation(profile);
      }
      administrators = await window.naapRequest(administratorsPath);
      await loadGroups();
      find("management-login").hidden = true;
      message("");
      renderManagementDashboard = (await panelModule)?.renderManagementDashboard;
      const panelStatus = find("management-panel-status");
      panelStatus.hidden = Boolean(renderManagementDashboard);
      if (!renderManagementDashboard) {
        panelStatus.querySelector("p").textContent = "A visão geral está indisponível. Recarregue para tentar novamente.";
      }
      if (currentSection() === "inicio") render();
    } catch (error) {
      recover(error);
    }
  });
}

async function update(data, groupId, form) {
  const revoking = data.operation === "revoke";
  const managingAdmin = ["create-administrator", "revoke-administrator"].includes(data.operation);
  let focusAfterRevoke = false;
  await run(async () => {
    const payload = groupId ? { ...data, group_id: groupId } : data;
    try {
      await window.naapRequest(managingAdmin ? administratorsPath : managementPath, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload),
      });
      form?.reset();
    } catch (error) {
      if (error.status === 401 || error.status === 403) recover(error);
      else if (revoking) {
        find("access-client-status").textContent = error.message;
        message("");
      } else message(error.message, true);
      return;
    } finally {
      if (form?.elements.password) form.elements.password.value = "";
    }
    try {
      if (managingAdmin) {
        administrators = await window.naapRequest(administratorsPath);
        render();
      } else if (groupId) {
        const next = await directory(groupId);
        groups = groups.map((group) => group.id === groupId ? { id: group.id, name: group.name, ...next } : group);
        render();
      } else await loadGroups();
      if (revoking && clientDialog.open) {
        clientDialog.close();
        focusAfterRevoke = true;
      }
      message(revoking ? "Concessão revogada." : "Alteração salva.");
    } catch (error) {
      recover(error, true);
    }
  });
  if (focusAfterRevoke) find("access-portfolio-title").focus();
}

for (const form of forms) {
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(form));
    data.operation = form.dataset.operation;
    if (data.operation === "assign") {
      const selected = selection();
      if (!selected?.person.enabled) return;
      data.username = selected.person.username;
      data.cnpj = data.cnpj === "municipality" ? null : data.cnpj.toUpperCase();
      update(data, selected.group.id, form);
    } else if (["create-group", "create-administrator"].includes(data.operation)) update(data, "", form);
    else if (groupFilter.value) {
      if (data.cnpj) data.cnpj = data.cnpj.toUpperCase();
      update(data, groupFilter.value, form);
    }
  });
}

function resetPerson() {
  selectedPerson = null;
  assignment.reset();
  render();
}
groupFilter.addEventListener("change", () => {
  for (const form of forms) if (form.querySelector("[data-requires-group]")) form.reset();
  resetPerson();
});
search.addEventListener("input", resetPerson);
stateFilter.addEventListener("change", resetPerson);
window.addEventListener("hashchange", () => {
  resetPerson();
  focusSection();
});
assignment.elements.ibge.addEventListener("change", updateScopes);
find("access-back").addEventListener("click", () => {
  const previous = selectedPerson;
  resetPerson();
  const card = [...find("access-groups").querySelectorAll("[data-user]")].find(({ dataset }) =>
    dataset.group === previous?.groupId && dataset.user === previous.username);
  (card || search).focus();
});
find("access-revoke-start").addEventListener("click", () => showRevokeConfirmation(true));
find("access-revoke-cancel").addEventListener("click", () => showRevokeConfirmation(false));
find("access-revoke-submit").addEventListener("click", () => {
  if (selectedClient) update({ operation: "revoke", assignment_id: selectedClient.grantId }, selectedClient.groupId);
});
clientDialog.addEventListener("cancel", (event) => { if (busy) event.preventDefault(); });
clientDialog.addEventListener("close", () => { selectedClient = null; });
find("management-retry").addEventListener("click", reload);
reload();
